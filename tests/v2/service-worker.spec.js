const { firefox } = require('@playwright/test');
const { test, expect, fileRequest } = require('./fixtures');

test('accepting an update reloads the page and preserves a saved wiki offline', async ({ page, storage, server }) => {
  const url = storage.root + 'before-update.html';
  const html = '<h1>Saved before update</h1>';
  expect((await fileRequest(page, url, 'PUT', html)).status).toBe(200);
  await page.goto(storage.root);
  server.updateWorker();
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    await registration.update();
  });
  const update = page.getByRole('button', { name: 'Update now' });
  await expect(update).toBeVisible();
  expect(await page.evaluate(async () => Boolean((await navigator.serviceWorker.ready).waiting))).toBe(true);
  await Promise.all([
    page.waitForEvent('load'),
    update.click(),
  ]);
  expect(await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return performance.getEntriesByType('navigation')[0].type === 'reload' &&
      !registration.waiting && navigator.serviceWorker.controller === registration.active;
  })).toBe(true);
  await server.stop();
  await page.getByRole('link', { name: 'before-update.html' }).click();
  await expect(page.getByRole('heading')).toHaveText('Saved before update');
});

test('a missing template fails only the affected page online and offline', async ({ page, storage, server }) => {
  const url = storage.root + 'saved.html';
  expect((await fileRequest(page, url, 'PUT', 'saved')).status).toBe(200);
  const template = '/v2/pages/directory.html';
  // Chromium can replace an empty 500 navigation with its own error page.
  // Observe the worker response before that happens, keeping the main tab usable.
  async function openDirectory() {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === storage.root);
    await page.evaluate(path => {
      const frame = document.createElement('iframe');
      frame.src = path;
      document.body.append(frame);
    }, storage.root);
    expect((await response).status()).toBe(500);
  }
  server.missing.add(template);
  await openDirectory();
  expect(await page.evaluate(async path => {
    for (const key of await caches.keys()) {
      if (await (await caches.open(key)).delete(path)) return true;
    }
    return false;
  }, template)).toBe(true);
  await server.stop();
  await openDirectory();
  expect((await fileRequest(page, url)).bytes).toEqual([...Buffer.from('saved')]);
});

test('explains blocked storage on direct wiki links in Firefox private windows', async ({ browserName, baseURL }) => {
  test.skip(browserName !== 'firefox');
  const browser = await firefox.launch({ firefoxUserPrefs: { 'browser.privatebrowsing.autostart': true } });
  try {
    const page = await browser.newPage({ baseURL });
    await page.goto('/v2/');
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await expect(page.getByRole('link', { name: 'Browser Storage' })).toBeVisible();
    expect((await page.goto('/v2/i/wiki.html')).status()).toBe(403);
    await expect(page.getByRole('heading')).toHaveText('Browser storage unavailable');
    await expect(page.getByText(/private window.*regular window/)).toBeVisible();
    expect(await fileRequest(page, '/v2/i/')).toMatchObject({ status: 403, bytes: [] });
    await page.getByRole('link', { name: 'Return to TiddlyStow' }).click();
    await expect(page).toHaveURL(baseURL + '/v2/');
  } finally {
    await browser.close();
  }
});
