const { test, expect, fileRequest } = require('./fixtures');

test('creates nested directories and opens a wiki with an encoded filename', async ({ page, storage }) => {
  const parent = storage.root + 'Projects/';
  const directory = parent + 'Notes/';
  const name = 'Notes #1 – café.html';
  const url = directory + encodeURIComponent(name);

  await page.goto(storage.root);
  const input = page.getByRole('textbox', { name: 'New directory path or name' });
  await input.fill('Projects/Notes');
  await input.press('Enter');
  await expect(page).toHaveURL(directory);
  expect((await fileRequest(page, directory, 'PUT')).status).toBe(204);

  expect((await fileRequest(page, url, 'PUT', '<h1>Project notes</h1>')).status).toBe(200);
  expect((await fileRequest(page, url + '/', 'PUT')).status).toBe(409);

  const breadcrumbs = page.getByRole('navigation', { name: 'Breadcrumbs' });
  await breadcrumbs.getByRole('link', { name: 'Projects' }).click();
  await expect(page).toHaveURL(parent);
  await page.getByRole('link', { name: 'Notes/', exact: true }).click();
  await expect(page).toHaveURL(directory);
  await expect(page.getByRole('link', { name: /Open in frame/ })).toHaveCount(storage.directory ? 1 : 0);
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { name: 'Project notes' })).toBeVisible();
});

test('redirects a directory URL to its trailing-slash form', async ({ page, storage }) => {
  const url = storage.root + 'Notes';
  expect((await fileRequest(page, url + '/', 'PUT')).status).toBe(201);

  const response = await page.goto(url);
  await expect(page).toHaveURL(url + '/');
  expect(response.status()).toBe(200);
});

test('an attachment PUT relative to a wiki creates missing parent directories', async ({ page, storage }) => {
  const wiki = storage.root + 'wiki.html';
  const directory = storage.root + 'files/images/';
  const attachment = directory + 'photo.bin';
  const bytes = [0, 128, 255];
  expect((await fileRequest(page, wiki, 'PUT', '<h1>Attachment wiki</h1>')).status).toBe(200);
  await page.goto(wiki);
  expect((await fileRequest(page, directory)).status).toBe(404);

  expect((await fileRequest(page, 'files/images/photo.bin', 'PUT', bytes)).status).toBe(200);
  expect(await fileRequest(page, attachment)).toMatchObject({ status: 200, bytes });
  await page.goto(storage.root);
  await page.getByRole('link', { name: 'files/', exact: true }).click();
  await page.getByRole('link', { name: 'images/', exact: true }).click();
  await expect(page).toHaveURL(directory);
  await expect(page.getByRole('link', { name: 'photo.bin', exact: true })).toBeVisible();
});

test('Create Wiki round-trips URL-sensitive filename characters', async ({ page, storage }) => {
  // Chromium's native filesystem rejects question marks even on Linux.
  const title = storage.directory ? 'Notes %2F #1' : 'Notes %2F ? #1';
  const name = title + '.html';
  const encodedName = storage.directory ? 'Notes%20%252F%20%231.html' : 'Notes%20%252F%20%3F%20%231.html';
  const url = storage.root + encodedName;
  await page.goto(storage.root);
  const input = page.getByRole('textbox', { name: 'New wiki path or name' });
  await input.fill(title);
  await input.press('Enter');
  await expect(page).toHaveURL(url);

  await page.getByLabel('Upload TiddlyWiki file').setInputFiles({
    name: 'source.html',
    mimeType: 'text/html',
    buffer: Buffer.from('<h1>Special filename</h1>'),
  });
  await expect(page.getByRole('heading', { name: 'Special filename' })).toBeVisible();
  await page.goto(storage.root);
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole('heading', { name: 'Special filename' })).toBeVisible();
});

test('the breadcrumb house links home from directories and the mount list', async ({ page, storage }) => {
  const paths = [storage.root];
  if (storage.directory) paths.push('/v2/e/');
  for (const path of paths) {
    await page.goto(path);
    const home = page.getByRole('link', { name: 'Home', exact: true });
    await expect(home).toHaveText('⌂');
    await home.click();
    await expect(page).toHaveURL('/v2/');
  }
});
