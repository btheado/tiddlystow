function fileETag(file) {
  return `"${file.lastModified}-${file.size}"`;
}

function getFileResponse(file, request) {
  const headers = {
    'Content-Type': file.type || 'text/html',
    'Content-Length': file.size,
    'Accept-Ranges': 'bytes',
    'ETag': fileETag(file)
  };
  if (request.method === 'HEAD') {
    return new Response(null, { headers });
  }

  const ifRange = request.headers.get('If-Range');
  const range = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get('Range'));
  if (!range || (!range[1] && !range[2]) || (ifRange !== null && ifRange !== headers.ETag)) {
    return new Response(file, { headers });
  }
  const [, first, last] = range;
  if (first && last && Number(first) > Number(last)) {
    return new Response(file, { headers });
  }

  const start = first ? Number(first) : Math.max(0, file.size - Number(last));
  if (start >= file.size) {
    headers['Content-Range'] = `bytes */${file.size}`;
    headers['Content-Length'] = 0;
    return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers });
  }
  const end = first && last ? Math.min(Number(last), file.size - 1) : file.size - 1;
  headers['Content-Range'] = `bytes ${start}-${end}/${file.size}`;
  headers['Content-Length'] = end - start + 1;
  return new Response(file.slice(start, end + 1), { status: 206, statusText: 'Partial Content', headers });
}

async function directory(root, parts, create = false) {
  for (const name of parts) {
    root = await root.getDirectoryHandle(name, { create });
  }
  return root;
}

async function listEntries(handle, sizes) {
  const entries = [];
  for await (const entry of handle.values()) {
    const { kind, name } = entry;
    const item = { kind, name };
    if (sizes && kind === 'file') item.size = (await entry.getFile()).size;
    entries.push(item);
  }
  return entries.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
}

function empty(status, headers) {
  return new Response(null, { status, headers });
}

async function putFile(parent, name, request, body) {
  const match = request.headers.get('If-Match');
  const exclusive = request.headers.get('If-None-Match') === '*';
  let handle;
  try {
    handle = await parent.getFileHandle(name);
    if (exclusive) return empty(412);
    if (match !== null && match !== '*') {
      const tag = fileETag(await handle.getFile());
      if (!match.split(',').some(candidate => candidate.trim() === tag)) return empty(412);
    }
  } catch (error) {
    if (exclusive && error.name === 'TypeMismatchError') return empty(412);
    if (error.name !== 'NotFoundError') throw error;
    if (match !== null) return empty(412);
    handle = await parent.getFileHandle(name, { create: true });
  }

  const writer = await handle.createWritable();
  await writer.write(body);
  await writer.close();
  return empty(exclusive ? 201 : 200, { ETag: fileETag(await handle.getFile()) });
}

async function mutate(request, root, parts, folder) {
  const name = parts.at(-1);
  if (!name) return empty(400);
  const put = request.method === 'PUT';
  const conditional = request.headers.has('If-Match');
  if (put && conditional && request.headers.get('If-None-Match') === '*') return empty(412);
  const body = put && !folder ? await request.blob() : null;

  // A file can be reached via several mounts. Serialize by basename across tabs.
  return navigator.locks.request('tiddlystow:put:' + name.normalize().toLowerCase(), async () => {
    const parent = await directory(root, parts.slice(0, -1), put && !conditional);
    if (!put) {
      await parent.removeEntry(name);
      return empty(204);
    }
    if (!folder) return putFile(parent, name, request, body);
    try {
      await parent.getDirectoryHandle(name);
      return empty(204);
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
      await parent.getDirectoryHandle(name, { create: true });
      return empty(201);
    }
  });
}

// The optional listing callback can supply a different representation.
async function serveFiles(request, root, parts, listing) {
  const { method } = request;
  const allow = 'OPTIONS, GET, HEAD, DELETE, PUT';
  const url = new URL(request.url);
  const folder = url.pathname.endsWith('/');
  try {
    if (method === 'OPTIONS') return empty(200, { Allow: allow, DAV: '0' });
    if (method === 'PUT' || method === 'DELETE') return await mutate(request, root, parts, folder);
    if (method !== 'GET' && method !== 'HEAD') return empty(405, { Allow: allow });
    if (folder) {
      const handle = await directory(root, parts);
      if (method === 'HEAD') return empty(200, { 'Content-Type': 'application/json' });
      const entries = await listEntries(handle, Boolean(listing));
      return listing ? listing(entries) : Response.json(entries);
    }
    const parent = await directory(root, parts.slice(0, -1));
    try {
      const file = await parent.getFileHandle(parts.at(-1));
      return getFileResponse(await file.getFile(), request);
    } catch (error) {
      if (error.name !== 'TypeMismatchError') throw error;
      return Response.redirect(url.origin + url.pathname + '/', 301);
    }
  } catch (error) {
    if (error.name === 'NotFoundError') {
      return empty(method === 'PUT' && request.headers.has('If-Match') ? 412 : 404);
    }
    if (['TypeMismatchError', 'InvalidModificationError'].includes(error.name)) return empty(409);
    if (error.name === 'NotAllowedError') return empty(403);
    throw error;
  }
}
