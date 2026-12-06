const { test, expect, fileRequest } = require('./fixtures');

test('reopens and saves a wiki offline from the cached start page', async ({ page, storage, server }) => {
  const url = storage.root + 'offline.html';
  expect((await fileRequest(page, url, 'PUT', '<h1>Before disconnect</h1>')).status).toBe(200);
  await server.stop();
  // An uncached URL would still resolve at the static server if the worker were online.
  expect(await page.evaluate(() => fetch('/v2/index.html?network-probe').then(() => true, () => false))).toBe(false);
  await page.reload();
  await page.getByRole('link', { name: storage.directory ? 'Local Folder Access' : 'Browser Storage' }).click();
  if (storage.directory) {
    await page.getByRole('link', { name: 'mount', exact: true }).click();
  }
  await page.getByRole('link', { name: 'offline.html', exact: true }).click();
  await expect(page.getByRole('heading')).toHaveText('Before disconnect');
  expect((await fileRequest(page, url, 'PUT', '<h1>Saved offline</h1>')).status).toBe(200);
  await page.reload();
  await expect(page.getByRole('heading')).toHaveText('Saved offline');
});
