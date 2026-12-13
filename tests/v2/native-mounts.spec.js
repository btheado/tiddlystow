const { test, expect, fileRequest } = require('./fixtures');
const fs = require('node:fs/promises');
const path = require('node:path');

test('the directory permission page shows unsuccessful requests and reloads on grant', async ({ page, storage }) => {
  // Show the permission page once, then let the real grant serve the directory on reload.
  const [worker] = page.context().serviceWorkers();
  await worker.evaluate(() => {
    FileSystemDirectoryHandle.prototype.queryPermission = async () => {
      delete FileSystemDirectoryHandle.prototype.queryPermission;
      return 'prompt';
    };
  });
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
