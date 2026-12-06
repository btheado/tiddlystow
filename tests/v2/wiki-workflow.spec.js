const { test, expect, fileRequest } = require('./fixtures');

const { readFile } = require('node:fs/promises');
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

test('imports a wiki and exports the original bytes from the directory', async ({ page, storage }) => {
  const name = 'imported.html';
  const url = storage.root + name;
  const html = Buffer.from('<!doctype html>\r\n<meta charset="utf-8">\r\n<h1>Café wiki</h1>\r\n');
  const creator = await page.goto(url);
  expect(creator.status()).toBe(404);

  await page.getByLabel('Upload TiddlyWiki file').setInputFiles({
    name: 'local-copy.html',
    mimeType: 'text/html',
    buffer: html,
  });
  await expect(page.getByRole('heading', { name: 'Café wiki' })).toBeVisible();

  await page.goto(storage.root);
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { name: 'Café wiki' })).toBeVisible();

  await page.goto(storage.root);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export ' + name }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(name);
  expect(await readFile(await download.path())).toEqual(html);
});
