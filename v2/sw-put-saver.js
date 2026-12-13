importScripts('files.js', 'idbKeyval.js', 'mounts.js', 'storage.js', 'pages.js');

const routes = new Map([['i', opfs], ['e', nativefs]]);
const scope = new URL(self.registration.scope);

function storageKey(route) {
  return (scope.pathname + route).replaceAll('/', '#');
}

async function dispatch(request, route, path) {
  try {
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
    if (parts.some(name => name === '.' || name === '..' || /[\/\\\0]/.test(name))) return empty(400);
    const key = storageKey(route);
    const page = request.mode === 'navigate' && request.method === 'GET' && self.renderPage;
    return await routes.get(route)({ request, key, parts, page });
  } catch (error) {
    if (error instanceof URIError) return empty(400);
    console.error(error);
    return empty(500);
  }
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (!request.url.startsWith(scope.href)) return;
  const path = new URL(request.url).pathname.slice(scope.pathname.length);
  const slash = path.indexOf('/');
  const route = path.slice(0, slash);
  if (slash >= 0 && routes.has(route)) {
    event.respondWith(dispatch(request, route, path.slice(slash + 1)));
  }
});

self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') event.waitUntil(self.skipWaiting());
});
