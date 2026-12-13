// Optional presentation and offline assets. Only intercept known static URLs.
const cacheName = 'stow:' + self.registration.scope + ':2';
const pages = {
  directory: ['File Directory', 'directory-list'],
  mounts: ['External Directories', 'directory-list'],
  wiki: ['Create TiddlyWiki', 'wiki-creator'],
  permission: ['Directory permission', 'nativefs'],
  missing: ['Directory not found', 'nativefs'],
  persist: ['Protect browser storage', 'opfs']
};
const assets = [
  './', 'index.html', 'manifest.json', 'idbKeyval.js', 'mounts.js',
  '../favicon.ico', '../android-chrome-192x192.png', '../android-chrome-512x512.png',
  ...['layout', ...Object.keys(pages)].map(name => 'pages/' + name + '.html'),
  ...['sw-update', 'wiki-creator', 'directory-list', 'nativefs', 'opfs'].map(name => 'styles/' + name + '.css'),
  ...['sw-update', 'wiki-creator', 'pages'].map(name => 'scripts/' + name + '.js')
].map(path => new URL(path, self.registration.scope).href);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)));
});

async function asset(request) {
  try {
    return await fetch(request);
  } catch (error) {
    const cached = await caches.match(request, { cacheName });
    if (!cached) throw error;
    return cached;
  }
}

self.addEventListener('fetch', event => {
  if (event.request.method === 'GET' && assets.includes(event.request.url)) {
    event.respondWith(asset(event.request));
  }
});

async function renderPage(name, data, status = 200) {
  const base = self.registration.scope;
  const [title, style] = pages[name];
  const [layout, content] = await Promise.all(['layout', name].map(async file => {
    const response = await asset(base + 'pages/' + file + '.html');
    if (!response.ok) throw new Error('Cannot load page ' + file);
    return response.text();
  }));
  // Data is inert JSON. A filename cannot close the script element.
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  const html = layout.replace('{{title}}', title).replace('{{style}}', style)
    .replace('{{page}}', name).replace('{{content}}', () => content)
    .replaceAll('{{base}}', () => base)
    .replace('{{data}}', () => json);
  return new Response(html, { status, headers: { 'Content-Type': 'text/html;charset=utf-8' } });
}
