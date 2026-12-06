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
