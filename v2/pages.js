// Optional presentation, framed navigations and offline assets.
const cacheName = 'stow:' + self.registration.scope + ':3';
const pages = {
  frame: ['Mounted file', 'frame'],
  directory: ['File Directory', 'directory-list'],
  mounts: ['External Directories', 'directory-list'],
  wiki: ['Create TiddlyWiki', 'wiki-creator'],
  permission: ['Directory permission', 'nativefs'],
  missing: ['Directory not found', 'nativefs'],
  blocked: ['Browser storage unavailable', 'opfs'],
  persist: ['Protect browser storage', 'opfs']
};
const assets = [
  './', 'index.html', 'manifest.json', 'idbKeyval.js', 'mounts.js',
  '../favicon.ico', '../android-chrome-192x192.png', '../android-chrome-512x512.png',
  ...['layout', ...Object.keys(pages)].map(name => 'pages/' + name + '.html'),
  ...['sw-update', 'wiki-creator', 'directory-list', 'nativefs', 'opfs', 'frame'].map(name => 'styles/' + name + '.css'),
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

const frameRoot = new URL('frame/e/', self.registration.scope);

function framePage(url) {
  const path = url.pathname.slice(frameRoot.pathname.length);
  const match = /^@([a-z0-9-]+)\/(?:[^/]+\/)*[^/]+\.x?html?$/i.exec(path);
  if (!match) return empty(404);
  const file = new URL('e/' + path, self.registration.scope);
  file.search = url.search;
  return renderPage('frame', { key: storageKey('e'), slug: match[1], fileUrl: file.href });
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && request.url.startsWith(frameRoot.href)) {
    event.respondWith(framePage(new URL(request.url)));
  } else if (assets.includes(request.url)) {
    event.respondWith(asset(request));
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
