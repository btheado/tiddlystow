const { defineConfig } = require('@playwright/test');
module.exports = defineConfig({
  testDir: __dirname,
  workers: 1,
  projects: [
    { name: 'chromium-opfs', testIgnore: 'native-mounts.spec.js', use: { browserName: 'chromium' } },
    { name: 'firefox-opfs', testIgnore: 'native-mounts.spec.js', use: { browserName: 'firefox' } },
    { name: 'chromium-native', use: { browserName: 'chromium', nativeMount: true } },
  ],
});
