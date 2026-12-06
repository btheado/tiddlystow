const { test: base, expect, chromium, firefox } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');

const { startServer } = require('./server');

const test = base.extend({
  server: async ({}, use) => {
    const server = await startServer();
    try {
      await use(server);
    } finally {
      await server.stop();
    }
  },
  baseURL: async ({ server }, use) => use(server.url),
  nativeMount: [false, { option: true }],

  // Persistent profiles also let the native project preapprove writes to its test folder.
  context: async ({ browserName, baseURL, nativeMount }, use, testInfo) => {
    const profile = testInfo.outputPath('profile');
    if (nativeMount) {
      await fs.mkdir(path.join(profile, 'Default'), { recursive: true });
      // Restore a saved grant only for this test origin and directory.
      const origin = baseURL + ',*';
      const grant = {
        path: testInfo.outputPath('mount'),
        'display-name': 'mount',
        'is-directory': true,
        readable: true,
        writable: true,
      };
      const exceptions = {
        file_system_access_extended_permission: { [origin]: { setting: 1 } },
        file_system_access_chooser_data: { [origin]: { setting: { 'chosen-objects': [grant] } } },
      };
      const preferences = { profile: { content_settings: { exceptions } } };
      await fs.writeFile(path.join(profile, 'Default/Preferences'), JSON.stringify(preferences));
    }
    const browserType = browserName === 'firefox' ? firefox : chromium;
    const context = await browserType.launchPersistentContext(profile, {
      baseURL, channel: nativeMount ? 'chromium' : undefined,
    });
    try {
      await use(context);
    } finally {
      await context.close();
      await fs.rm(profile, { recursive: true, force: true });
    }
  },

  storage: async ({ page, nativeMount }, use, testInfo) => {
    // The landing page reloads on controllerchange. Start the test in a fresh
    // tab after the worker has claimed the page that registered it.
    const start = page.context().pages().find(tab => tab !== page);
    await start.goto('/v2/');
    await start.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await page.goto('/v2/');
    await start.close();
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    await page.addScriptTag({ url: '/v2/idbKeyval.js' });
    if (!nativeMount) {
      await page.evaluate(() => idbKeyval.set('#v2#i?storage_notice_shown', true));
      await use({ root: '/v2/i/' });
      return;
    }

    // A Chromium drop supplies a real OS directory handle. Seed the legacy key
    // so the first request also exercises migration to a named mount.
    const directory = testInfo.outputPath('mount');
    await fs.mkdir(directory, { recursive: true });
    await page.evaluate(() => {
      window.addEventListener('dragover', event => event.preventDefault());
      window.addEventListener('drop', event => {
        event.preventDefault();
        window.mountReady = event.dataTransfer.items[0].getAsFileSystemHandle()
          .then(handle => idbKeyval.set('#v2#e', handle));
      }, { once: true });
    });
    const session = await page.context().newCDPSession(page);
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await session.send('Input.dispatchDragEvent', {
        type, x: 10, y: 10, data: { items: [], files: [directory], dragOperationsMask: 1 },
      });
    }
    await page.waitForFunction(() => Boolean(window.mountReady));
    await page.evaluate(() => window.mountReady);
    await session.detach();
    await use({ root: '/v2/e/@mount/', directory });
  },
});

// Fetch in a controlled page so requests go through the production service worker.
async function fileRequest(page, url, method = 'GET', body, headers) {
  return page.evaluate(async args => {
    const { url, method, headers, body } = args;
    const response = await fetch(url, {
      method, headers, body: Array.isArray(body) ? new Uint8Array(body) : body,
    });
    return {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      bytes: Array.from(new Uint8Array(await response.arrayBuffer())),
    };
  }, { url, method, headers, body });
}

module.exports = { test, expect, fileRequest };
