const { test, expect, fileRequest } = require('./fixtures');
const fs = require('node:fs/promises');
const path = require('node:path');

async function promptOnce(page) {
  // Show the permission page once, then let the real grant serve the directory on reload.
  const [worker] = page.context().serviceWorkers();
  await worker.evaluate(() => {
    FileSystemDirectoryHandle.prototype.queryPermission = async () => {
      delete FileSystemDirectoryHandle.prototype.queryPermission;
      return 'prompt';
    };
  });
}

test('the directory permission page shows unsuccessful requests and reloads on grant', async ({ page, storage }) => {
  await promptOnce(page);
  await fs.writeFile(path.join(storage.directory, 'existing.html'), 'from disk');
  await page.goto(storage.root);
  await page.evaluate(() => {
    const results = ['prompt', 'denied', new DOMException('Request failed', 'SecurityError'), 'granted'];
    FileSystemDirectoryHandle.prototype.requestPermission = async ({ mode }) => {
      if (mode !== 'readwrite') throw new Error('Expected a read/write permission request');
      const result = results.shift();
      if (result instanceof Error) throw result;
      return result;
    };
  });

  const button = page.getByRole('button', { name: 'Request directory permission' });
  for (const result of ['prompt', 'denied', 'SecurityError: Request failed']) {
    await button.click();
    await expect(page.getByRole('status')).toContainText(result);
  }
  await button.click();
  await expect(page.getByRole('link', { name: 'existing.html' })).toBeVisible();
  expect(await page.evaluate(() => performance.getEntriesByType('navigation')[0].type)).toBe('reload');
});

test('a legacy directory appears as a named mount and disconnect preserves its files', async ({ page, storage }) => {
  await fs.writeFile(path.join(storage.directory, 'existing.html'), 'from disk');
  await page.goto('/v2/e/');
  await page.getByRole('link', { name: 'mount', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(storage.root + '$'));
  await expect(page.getByRole('link', { name: 'existing.html' })).toBeVisible();
  expect((await fileRequest(page, storage.root, 'DELETE')).status).toBe(204);
  expect((await fileRequest(page, storage.root + 'existing.html')).status).toBe(404);
  expect(await fs.readFile(path.join(storage.directory, 'existing.html'), 'utf8')).toBe('from disk');
});

test('an external file edit invalidates a previously read ETag', async ({ page, storage }) => {
  const file = path.join(storage.directory, 'external.html');
  const url = storage.root + 'external.html';
  await fs.writeFile(file, 'first version');
  const previous = await fileRequest(page, url);
  expect(previous.status).toBe(200);
  expect(previous.headers.etag).toMatch(/^".+"$/);
  await fs.writeFile(file, 'changed by an external editor');
  const save = await fileRequest(page, url, 'PUT', 'stale save', { 'If-Match': previous.headers.etag });
  expect(save.status).toBe(412);
  expect(await fs.readFile(file, 'utf8')).toBe('changed by an external editor');
});

test('upgrading saved v2 mounts preserves bookmarked slugs', async ({ page, storage }) => {
  const bookmark = '/v2/e/@mount-2/';
  await fs.writeFile(path.join(storage.directory, 'existing.html'), 'from disk');
  await page.evaluate(async () => {
    const key = '#v2#e';
    const handle = await idbKeyval.get(key);
    await idbKeyval.set(key + '?mounts', [{ name: handle.name, slug: 'mount-2' }]);
    await idbKeyval.set(key + '?mount:mount-2', handle);
    await idbKeyval.set(key + '?default-mount', 'mount-2');
    await idbKeyval.del(key);
  });

  const response = await fileRequest(page, bookmark + 'existing.html');
  expect(Buffer.from(response.bytes).toString()).toBe('from disk');
  await page.goto('/v2/e/');
  await expect(page.getByRole('link', { name: 'mount', exact: true })).toHaveAttribute('href', './@mount-2/');
  expect((await fileRequest(page, bookmark, 'DELETE')).status).toBe(204);
  expect((await fileRequest(page, bookmark)).status).toBe(404);
});

test('mount registry methods, redirects and missing bookmarks', async ({ page, storage }) => {
  const registry = '/v2/e/';
  const listing = await fileRequest(page, registry);
  expect(listing.status).toBe(200);
  expect(JSON.parse(Buffer.from(listing.bytes))).toEqual([{ name: 'mount', slug: 'mount' }]);
  expect(await fileRequest(page, registry, 'HEAD')).toMatchObject({ status: 200, bytes: [] });
  expect(await fileRequest(page, registry, 'DELETE')).toMatchObject({
    status: 405, headers: { allow: 'GET, HEAD' },
  });
  const bare = storage.root.slice(0, -1);
  expect((await fileRequest(page, bare, 'PUT', 'x')).status).toBe(400);
  const response = await page.goto(bare);
  expect((await response.request().redirectedFrom().response()).status()).toBe(301);
  expect(new URL(page.url()).pathname).toBe(storage.root);
  expect((await page.goto(registry + '@gone/notes.html')).status()).toBe(404);
  await expect(page.locator('#name')).toHaveText('@gone');
  await page.getByRole('link', { name: 'Return to external directories' }).click();
  await expect(page.getByRole('link', { name: 'mount', exact: true })).toBeVisible();
});

test('denied API requests cannot read or change native files', async ({ page, storage }) => {
  const file = path.join(storage.directory, 'private.html');
  await fs.writeFile(file, 'original');
  const [worker] = page.context().serviceWorkers();
  await worker.evaluate(() => {
    FileSystemDirectoryHandle.prototype.queryPermission = async () => 'denied';
  });
  for (const method of ['GET', 'PUT', 'DELETE']) {
    const response = await fileRequest(page, storage.root + 'private.html', method, method === 'PUT' ? 'x' : undefined);
    expect(response).toMatchObject({ status: 403, bytes: [] });
  }
  expect(await fs.readFile(file, 'utf8')).toBe('original');
});

test('attaching same-name and non-Latin directories keeps each bookmark distinct', async ({ page, storage }) => {
  await page.goto('/v2/e/');
  for (const name of ['mount', '筆記']) {
    // Substitute only the picker. OPFS supplies distinct, serializable directory handles.
    await page.evaluate(name => {
      window.showDirectoryPicker = async () => (await navigator.storage.getDirectory())
        .getDirectoryHandle(name, { create: true });
    }, name);
    await Promise.all([
      page.waitForEvent('load'),
      page.getByRole('button', { name: 'Attach Directory' }).click(),
    ]);
  }
  const listing = await fileRequest(page, '/v2/e/');
  expect(JSON.parse(Buffer.from(listing.bytes))).toEqual(expect.arrayContaining([
    { name: 'mount', slug: 'mount' },
    { name: 'mount', slug: 'mount-2' },
    { name: '筆記', slug: 'directory' },
  ]));
  for (const slug of ['mount', 'mount-2', 'directory']) {
    expect((await fileRequest(page, '/v2/e/@' + slug + '/note', 'PUT', slug)).status).toBe(200);
  }
  await page.reload();
  for (const slug of ['mount', 'mount-2', 'directory']) {
    const read = await fileRequest(page, '/v2/e/@' + slug + '/note');
    expect(Buffer.from(read.bytes).toString()).toBe(slug);
  }
  expect(await fs.readFile(path.join(storage.directory, 'note'), 'utf8')).toBe('mount');
  await page.getByRole('button', { name: 'Disconnect 筆記' }).click();
  await expect(page.getByRole('link', { name: '筆記' })).toHaveCount(0);
  expect((await fileRequest(page, '/v2/e/@directory/note')).status).toBe(404);
});

test('external HTML has a separate frame link that works offline and saves to the original file', async ({ page, storage, server }) => {
  const name = 'Notes #1%.html';
  const folder = storage.root + 'sub/';
  const direct = folder + encodeURIComponent(name);
  const framed = direct.replace('/v2/', '/v2/frame/');
  const file = path.join(storage.directory, 'sub', name);
  await fs.mkdir(path.dirname(file));
  await fs.writeFile(file, '<h1>Original</h1>');
  await fs.writeFile(path.join(storage.directory, 'sub', 'image.png'), '');
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(folder);
  await expect(page.getByRole('link', { name, exact: true })).toHaveJSProperty('href', new URL(direct, page.url()).href);
  const link = page.getByRole('link', { name: /Open in frame/ });
  await expect(link).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.locator('summary').click();
  await expect(page.locator('details p').first()).toBeVisible();
  await server.stop();
  await link.click();
  await expect(page).toHaveURL(framed);
  const wiki = page.frameLocator('iframe');
  await expect(wiki.getByRole('heading')).toHaveText('Original');
  expect(await page.evaluate(async () => {
    const [mount] = await readMounts(data.key);
    return mountedDirectoryHandle.isSameEntry(mount.handle);
  })).toBe(true);
  const suffix = '?view=all#Notes';
  await page.goto(framed + suffix);
  await expect(wiki.getByRole('heading')).toHaveText('Original');
  const frame = page.frame({ url: new URL(direct + suffix, page.url()).href });
  expect((await fileRequest(frame, frame.url(), 'PUT', 'saved from frame')).status).toBe(200);
  expect(await fs.readFile(file, 'utf8')).toBe('saved from frame');
});

test('a bookmarked frame can regain permission and reports a disconnected folder', async ({ page, storage }) => {
  const url = '/v2/frame/e/@mount/notes.html';
  await fs.writeFile(path.join(storage.directory, 'notes.html'), '<h1>Notes</h1>');
  await promptOnce(page);
  await page.goto(url);
  const wiki = page.frameLocator('iframe');
  await wiki.getByRole('button', { name: 'Request directory permission' }).click();
  await expect(wiki.getByRole('heading')).toHaveText('Notes');
  await expect(page).toHaveURL(url);
  expect((await fileRequest(page, storage.root, 'DELETE')).status).toBe(204);
  await page.reload();
  await expect(page.getByRole('status')).toContainText('no longer attached');
});

test('a framed edit survives worker activation in another tab', async ({ page, storage, server }) => {
  await fs.writeFile(path.join(storage.directory, 'notes.html'), '<textarea></textarea>');
  await page.goto('/v2/frame/e/@mount/notes.html');
  const editor = page.frameLocator('iframe').getByRole('textbox');
  await editor.fill('unsaved edit');
  const other = await page.context().newPage();
  await other.goto(storage.root);
  server.updateWorker();
  await page.evaluate(() => {
    navigator.serviceWorker.addEventListener('controllerchange', () => window.changed = true);
  });
  await other.evaluate(async () => (await navigator.serviceWorker.ready).update());
  await other.getByRole('button', { name: 'Update now' }).click();
  await page.waitForFunction(() => window.changed);
  await expect(editor).toHaveValue('unsaved edit');
});
