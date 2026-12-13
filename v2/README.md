# TiddlyStow v2

Run `python3 -m http.server 8000` from the repository root and open
[the start page](http://localhost:8000/v2/). Load it once online to install
the worker. No build step is needed. For a static deployment, serve the
repository over HTTPS so the worker can also cache the icons one level up.

The worker reuses the v2 OPFS folder and persistence preference. On first
access to external storage, it imports saved directory handles and keeps
their existing URL slugs. The browser may ask for permission again.
Only open trusted HTML and attach directories you trust. Stored HTML
runs with the site's origin and can send requests to the worker.

## Opening an external wiki in a frame

Click a filename to open it directly. If switching apps causes your browser
to lose folder permission, try **Open in frame** beside the filename.
For example, `frame/e/@wikis/notes.html` keeps the folder handle in the
outer page while the wiki loads and saves at `e/@wikis/notes.html`.
The browser tab may show a different title and icon. Permalinks and
permaviews inside the wiki may leave the address bar unchanged.

## HTTP interface

Use `fetch` from a page controlled by the worker. Paths are relative to its
scope. Use `i/` for OPFS or `e/@slug/` for a picked directory. GET on `e/`
lists attached names and slugs. DELETE on a mount root forgets the handle
and leaves the directory on disk.

| Request | Behavior within a filesystem |
| --- | --- |
| OPTIONS | Advertise DAV and supported methods for PUT savers |
| GET, HEAD | File metadata and ETag, with bytes for GET and single byte ranges with If-Range |
| GET on a directory | JSON array of kind and name. Directory paths end in a slash |
| PUT | Save bytes, create missing parents, return the resulting ETag |
| PUT with If-Match | Require a matching strong ETag or an existing file for `*` |
| PUT with If-None-Match: * | Create only, returning 201 or 412 if occupied |
| PUT with trailing slash | Create a directory, returning 201 or 204 if already present |
| DELETE | Remove a file or empty directory |

As in v2, tags use modification time and size. Web Locks serialize local
saves by basename. External applications can still change files independently.

## Using the core

[files.js](files.js) works on its own. It needs a Request, an authorized
FileSystemDirectoryHandle and decoded path components relative to that handle.
An optional fourth argument receives directory entries including sizes and
returns a Response. Without it, directory reads return JSON.

[sw-put-saver.js](sw-put-saver.js) matches same-origin routes, validates path
segments and calls a handler. To add another isolated OPFS root, add
`routes.set('notes', opfs)` after the route map. To use your own handle
provider, add a handler like this one and supply your own `openProject`.

```js
routes.set('project', async ({ request, parts, key }) => {
  const root = await openProject(key);
  return serveFiles(request, root, parts);
});
```

[storage.js](storage.js) provides OPFS and native adapters. [mounts.js](mounts.js)
shares the IndexedDB registry between the worker and the picker. Native access
requires a read/write grant. Navigating to a protected path opens the permission
page, where a click requests access and a grant reloads the original URL.
API requests receive 403 while access is unavailable.

On first navigation to a stored OPFS file, the page offers to request
persistent storage if needed. A denial allows continuing. Visit
`i/?request_eviction_protection` to retry. Persistence applies to the origin
and does not protect against clearing site data.

## Replacing the UI

Edit [pages/layout.html](pages/layout.html) and the fragments under
[pages/](pages/) directly. [pages.js](pages.js) loads them from the network
with an offline cache fallback. It passes inert JSON to [scripts/pages.js](scripts/pages.js).
Use `{{base}}` for assets relative to the worker scope. Update the asset list
and cache version in pages.js when releasing changed offline assets.

For an API-only worker, remove `'pages.js'` from the import list. This also
removes offline caching of UI assets. Provide your own window controls for
the directory picker, permission requests and storage persistence. To replace
the renderer, import a script defining `self.renderPage(name, data, status = 200)`
that returns a Response or a promise for one. Only GET navigations use it.
The built-in wiki creator handles missing files on navigation. Fetches get 404.

## Browser tests

Install dependencies with `npm ci --prefix tests/v2` and install Chromium and
Firefox with `tests/v2/node_modules/.bin/playwright install chromium firefox`.
Run `npm test --prefix tests/v2` from the repository root. To run just the
native directory tests, use `npm test --prefix tests/v2 -- --project=chromium-native`.
