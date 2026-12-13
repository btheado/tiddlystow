async function opfs({ request, key, parts, page }) {
  const notice = key + '?storage_notice_shown';
  const url = new URL(request.url);
  if (page && !parts.length && url.searchParams.has('request_eviction_protection')) {
    url.searchParams.delete('request_eviction_protection');
    return page('persist', { notice, next: url.href }, 403);
  }

  let root;
  try {
    const directory = await navigator.storage.getDirectory();
    root = await directory.getDirectoryHandle(key, { create: true });
  } catch (error) {
    // Firefox private windows expose getDirectory but deny access when called.
    if (error.name !== 'SecurityError' && error.name !== 'NotAllowedError') throw error;
    return page ? page('blocked', {}, 403) : empty(403);
  }
  const response = await browse(request, root, parts, page, { notice });
  // Never replace an attachment, range response or API read with a prompt.
  if (page && response.status === 200 && response.headers.has('ETag') &&
      !await navigator.storage.persisted?.() && !await idbKeyval.get(notice)) {
    return page('persist', { notice }, 403);
  }
  return response;
}

async function nativefs({ request, key, parts, page }) {
  const mounts = await readMounts(key);
  if (!parts.length) {
    const entries = mounts.map(({ slug, handle }) => ({ name: handle.name, slug }));
    if (page) return page('mounts', { key, entries });
    if (request.method === 'GET') return Response.json(entries);
    if (request.method === 'HEAD') return empty(200);
    return empty(405, { Allow: 'GET, HEAD' });
  }
  const prefix = parts.shift();
  const mount = mounts.find(m => '@' + m.slug === prefix);
  if (!mount) return page ? page('missing', { prefix }, 404) : empty(404);
  if (!parts.length && request.method === 'DELETE') {
    await editMounts(key, list => {
      const index = list.findIndex(m => m.slug === mount.slug);
      if (index >= 0) list.splice(index, 1);
    });
    return empty(204);
  }
  if (!parts.length && !new URL(request.url).pathname.endsWith('/')) {
    if (!['GET', 'HEAD'].includes(request.method)) return empty(400);
    return Response.redirect(new URL(request.url).pathname + '/', 301);
  }
  const { handle, slug } = mount;
  if (await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') {
    return page ? page('permission', { key, slug }, 403) : empty(403);
  }
  return browse(request, handle, parts, page, { mount: handle.name });
}

async function browse(request, root, parts, page, data) {
  const listing = page && (entries => page('directory', { ...data, parts, entries }));
  const response = await serveFiles(request, root, parts, listing);
  if (page && response.status === 404 && !new URL(request.url).pathname.endsWith('/')) {
    return page('wiki', { name: parts.join('/') }, 404);
  }
  return response;
}
