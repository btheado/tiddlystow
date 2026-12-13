const { test, expect, fileRequest } = require('./fixtures');
const fs = require('node:fs/promises');
const path = require('node:path');

test('a bookmarked wiki survives saves and reloads until deleted', async ({ page, storage, context }) => {
  const url = storage.root + 'my%20wiki.html';
  const original = '<h1>Original wiki</h1>';
  const updated = '<h1>Saved revision</h1>';
  const created = await fileRequest(page, url, 'PUT', original);
  expect(created.status).toBe(200);
  const tab = await context.newPage();
  await tab.goto(url);
  await expect(tab.getByRole('heading')).toHaveText('Original wiki');
  expect((await fileRequest(page, url, 'PUT', updated)).status).toBe(200);
  await tab.reload();
  await expect(tab.getByRole('heading')).toHaveText('Saved revision');
  if (storage.directory) {
    expect(await fs.readFile(path.join(storage.directory, 'my wiki.html'), 'utf8')).toBe(updated);
  }
  expect((await fileRequest(page, url, 'DELETE')).status).toBe(204);
  expect((await fileRequest(tab, url)).status).toBe(404);
});

test('only one of two tabs can save with the same ETag', async ({ page, storage, context }) => {
  const url = storage.root + 'concurrent.html';
  const created = await fileRequest(page, url, 'PUT', 'original');
  expect(created.status).toBe(200);
  const tag = created.headers.etag;
  expect(tag).toMatch(/^".+"$/);
  const tab = await context.newPage();
  await tab.goto('/v2/');
  const head = await fileRequest(tab, url, 'HEAD');
  expect(head).toMatchObject({ status: 200, headers: { etag: tag }, bytes: [] });
  const bodies = ['first revision', 'a second revision'];
  const writes = await Promise.all([
    fileRequest(page, url, 'PUT', bodies[0], { 'If-Match': tag }),
    fileRequest(tab, url + '?tab=2', 'PUT', bodies[1], { 'If-Match': tag }),
  ]);
  expect(writes.map(write => write.status).sort()).toEqual([200, 412]);
  const winner = writes.findIndex(write => write.status === 200);
  const nextTag = writes[winner].headers.etag;
  expect(nextTag).toMatch(/^".+"$/);
  expect(nextTag).not.toBe(tag);
  expect(await fileRequest(tab, url)).toMatchObject({
    status: 200, headers: { etag: nextTag }, bytes: [...Buffer.from(bodies[winner])],
  });
  const save = condition => fileRequest(tab, url, 'PUT', 'new content', { 'If-Match': condition });
  expect((await save('W/' + nextTag)).status).toBe(412);
  expect((await save('"old", ' + nextTag)).status).toBe(200);
  expect((await save('*')).status).toBe(200);
  expect((await fileRequest(tab, url, 'DELETE')).status).toBe(204);
  expect((await save(nextTag)).status).toBe(412);
  expect((await save('*')).status).toBe(412);
  expect((await fileRequest(tab, url)).status).toBe(404);
});

test('create-only PUT preserves the first attachment when two tabs race', async ({ page, storage, context }) => {
  const url = storage.root + 'files/images/photo.bin';
  const headers = { 'If-None-Match': '*' };
  const tab = await context.newPage();
  await tab.goto('/v2/');
  const bodies = [[0, 128, 255], [1, 129, 254]];

  const uploads = await Promise.all([
    fileRequest(page, url, 'PUT', bodies[0], headers),
    fileRequest(tab, url + '?tab=2', 'PUT', bodies[1], headers),
  ]);
  expect(uploads.map(upload => upload.status).sort()).toEqual([201, 412]);
  const winner = uploads.findIndex(upload => upload.status === 201);
  const tag = uploads[winner].headers.etag;
  expect(tag).toMatch(/^".+"$/);
  expect((await fileRequest(tab, url, 'PUT', [42], headers)).status).toBe(412);
  expect(await fileRequest(page, url)).toMatchObject({
    status: 200, headers: { etag: tag }, bytes: bodies[winner],
  });

  const retryUrl = storage.root + 'files/images/photo-2.bin';
  expect((await fileRequest(tab, retryUrl, 'PUT', bodies[1 - winner], headers)).status).toBe(201);
  expect(await fileRequest(page, retryUrl)).toMatchObject({ status: 200, bytes: bodies[1 - winner] });
});

test('failed saves preserve the previous bytes and allow a retry', async ({ page, storage, browserName }) => {
  test.skip(browserName !== 'chromium', 'Worker evaluation requires Chromium');
  const url = storage.root + 'recover.html';
  const original = 'previous revision';
  const saved = await fileRequest(page, url, 'PUT', original);
  expect(saved.status).toBe(200);
  const headers = { 'If-Match': saved.headers.etag };
  const [worker] = page.context().serviceWorkers();
  for (const [method, error, status] of [
    ['createWritable', 'NotAllowedError', 403],
    ['write', 'QuotaExceededError', 500],
    ['close', 'UnknownError', 500],
  ]) {
    await worker.evaluate(({ method, error }) => {
      const prototype = method === 'createWritable'
        ? FileSystemFileHandle.prototype : FileSystemWritableFileStream.prototype;
      const original = prototype[method];
      prototype[method] = async function () {
        prototype[method] = original;
        // Discard the temporary file as a failed stream would, even after write succeeded.
        if (method !== 'createWritable') await this.abort();
        throw new DOMException('Simulated ' + method + ' failure', error);
      };
    }, { method, error });
    expect((await fileRequest(page, url, 'PUT', 'replacement', headers)).status, method).toBe(status);
    expect(await fileRequest(page, url)).toMatchObject({
      status: 200, headers: { etag: saved.headers.etag }, bytes: [...Buffer.from(original)],
    });
  }
  expect((await fileRequest(page, url, 'PUT', 'retry', headers)).status).toBe(200);
  expect((await fileRequest(page, url)).bytes).toEqual([...Buffer.from('retry')]);
});
