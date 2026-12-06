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
