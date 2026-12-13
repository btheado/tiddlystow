const { test, expect, fileRequest } = require('./fixtures');

test('file APIs work independently of the HTML pages', async ({ page, storage }) => {
  const root = storage.root;
  const file = root + 'a.bin';
  const options = await fileRequest(page, file, 'OPTIONS');
  expect(options.headers.dav).toBe('0');
  expect(options.headers.allow).toContain('PUT');
  expect((await fileRequest(page, file, 'POST')).status).toBe(405);
  expect((await fileRequest(page, root + 'bad%2Fname', 'PUT', 'x')).status).toBe(400);
  expect((await fileRequest(page, root + '%ZZ')).status).toBe(400);
  const bytes = [255, 0, 13, 10];
  expect((await fileRequest(page, file, 'PUT', bytes, { 'Content-Type': 'text/plain' })).status).toBe(200);
  expect((await fileRequest(page, file)).bytes).toEqual(bytes);
  const listing = await fileRequest(page, root);
  expect(JSON.parse(Buffer.from(listing.bytes))).toEqual([{ kind: 'file', name: 'a.bin' }]);
  expect((await fileRequest(page, root, 'HEAD')).bytes).toEqual([]);
  expect(await fileRequest(page, root + 'missing')).toMatchObject({ status: 404, bytes: [] });
});

test('declined persistence allows continuing and retrying offline', async ({ page, storage, server, browserName }) => {
  test.skip(Boolean(storage.directory) || browserName !== 'chromium');
  const [worker] = page.context().serviceWorkers();
  await worker.evaluate(() => { navigator.storage.persisted = async () => false; });
  await page.addInitScript(() => {
    navigator.storage.persisted = async () => false;
    navigator.storage.persist = async () => false;
  });
  await page.evaluate(() => idbKeyval.del('#v2#i?storage_notice_shown'));
  const url = storage.root + 'note.html';
  const html = '<h1>My note</h1>';
  await fileRequest(page, url, 'PUT', html);
  expect((await fileRequest(page, url)).bytes).toEqual([...Buffer.from(html)]);
  await server.stop();
  expect((await page.goto(url)).status()).toBe(403);
  await page.getByText('Request protection from storage eviction').click();
  await page.getByText('Continue without eviction protection').click();
  await expect(page.getByRole('heading')).toHaveText('My note');
  await page.goto(storage.root);
  await page.getByText('Request eviction protection').click();
  await page.evaluate(() => { navigator.storage.persist = async () => true; });
  await page.getByText('Request protection from storage eviction').click();
  await expect(page).toHaveURL(storage.root);
});

test('page data preserves special characters as text', async ({ page, storage }) => {
  test.skip(Boolean(storage.directory));
  const name = '<img src=x onerror=alert(1)>$&{{base}}.html';
  await page.goto(storage.root + encodeURIComponent(name));
  await expect(page.locator('#name')).toHaveText(name);
  await expect(page.locator('img')).toHaveCount(0);
});

test('a second route can serve files with the page renderer disabled', async ({ page, storage, browserName }) => {
  test.skip(browserName !== 'chromium');
  const [worker] = page.context().serviceWorkers();
  await worker.evaluate(() => {
    self.renderPage = undefined;
    routes.set('other', opfs);
  });
  const url = '/v2/other/example.html';
  expect((await fileRequest(page, url, 'PUT', '<h1>Separate root</h1>')).status).toBe(200);
  expect((await fileRequest(page, storage.root + 'example.html')).status).toBe(404);
  const response = await page.goto('/v2/other/');
  expect(response.headers()['content-type']).toContain('application/json');
  await page.goto(url);
  await expect(page.getByRole('heading')).toHaveText('Separate root');
});

test('rejected mutations leave directories and their contents intact', async ({ page, storage }) => {
  const root = storage.root;
  const folder = root + 'notes/';
  const file = folder + 'wiki.html';
  expect((await fileRequest(page, root, 'PUT', '')).status).toBe(400);
  expect((await fileRequest(page, file, 'PUT', 'original')).status).toBe(200);
  expect((await fileRequest(page, root + 'notes', 'PUT', 'x', { 'If-None-Match': '*' })).status).toBe(412);
  expect((await fileRequest(page, root + 'notes', 'PUT', 'x')).status).toBe(409);
  expect((await fileRequest(page, file, 'PUT', 'x', { 'If-Match': '*', 'If-None-Match': '*' })).status).toBe(412);
  expect((await fileRequest(page, root + 'absent/file', 'PUT', 'x', { 'If-Match': '*' })).status).toBe(412);
  expect((await fileRequest(page, root + 'absent/')).status).toBe(404);
  expect((await fileRequest(page, folder, 'DELETE')).status).toBe(409);
  expect((await fileRequest(page, file)).bytes).toEqual([...Buffer.from('original')]);
  expect((await fileRequest(page, file, 'DELETE')).status).toBe(204);
  expect((await fileRequest(page, folder, 'DELETE')).status).toBe(204);
  expect((await fileRequest(page, folder)).status).toBe(404);
  // DELETE on a native mount root intentionally disconnects it.
  if (!storage.directory) expect((await fileRequest(page, root, 'DELETE')).status).toBe(400);
});
