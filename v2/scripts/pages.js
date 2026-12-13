const select = selector => document.querySelector(selector);
const data = JSON.parse(select('#data').textContent);

async function send(url, method) {
  const response = await fetch(url, { method });
  if (!response.ok) throw new Error(method + ' failed (' + response.status + ')');
  return response;
}

function on(element, action, event = 'click') {
  element.addEventListener(event, async e => {
    e.preventDefault();
    try {
      await action();
    } catch (error) {
      if (error.name !== 'AbortError') alert(error.message);
    }
  });
}

function row(name, path) {
  const item = select('template').content.firstElementChild.cloneNode(true);
  const link = item.querySelector('a');
  link.href = path;
  link.textContent = name;
  select('ul').append(item);
  return item;
}

function mountsPage() {
  breadcrumbs();
  on(select('#attachDirectoryButton'), async () => {
    const handle = await showDirectoryPicker({ mode: 'readwrite' });
    await editMounts(data.key, list => addMount(list, handle));
    location.reload();
  });
  for (const { name, slug } of data.entries) {
    const path = './@' + slug + '/';
    const button = row(name, path).querySelector('button');
    button.ariaLabel = 'Disconnect ' + name;
    on(button, async () => {
      await send(path, 'DELETE');
      location.reload();
    });
  }
  if (!data.entries.length) select('ul').textContent = 'No external directories attached.';
}

function breadcrumbs() {
  const labels = ['⌂', 'root'];
  if (data.mount) labels.push(data.mount);
  if (data.parts) labels.push(...data.parts);
  const nav = select('nav');
  labels.forEach((label, index) => {
    const depth = labels.length - index - 1;
    const crumb = document.createElement(depth ? 'a' : 'span');
    if (depth) crumb.href = '../'.repeat(depth);
    crumb.textContent = label;
    if (index === 0) {
      crumb.className = 'breadcrumb-home';
      crumb.setAttribute('aria-label', 'Home');
      crumb.title = 'Home';
    } else {
      nav.append(' / ');
    }
    nav.append(crumb);
  });
}

function createForm(selector, folder) {
  const form = select(selector);
  on(form, async () => {
    const segments = form.elements.path.value.trim().split('/').filter(Boolean);
    if (!segments.length || segments.some(name => name === '.' || name === '..')) {
      throw new Error('Enter a path inside this directory.');
    }
    let path = './' + segments.map(encodeURIComponent).join('/');
    if (folder) {
      path += '/';
      await send(path, 'PUT');
    } else if (!/\.x?html?$/i.test(path)) {
      path += '.html';
    }
    location.href = path;
  }, 'submit');
}

async function directoryPage() {
  breadcrumbs();
  createForm('#wiki', false);
  createForm('#folder', true);
  for (const { name, kind, size } of data.entries) {
    const suffix = kind === 'directory' ? '/' : '';
    const path = './' + encodeURIComponent(name) + suffix;
    const item = row(name + suffix, path);
    if (suffix) {
      item.querySelector('.file-actions').remove();
      continue;
    }
    item.querySelector('.file-size').textContent = '(' + size.toLocaleString() + ' B)';
    if (data.mount && /\.x?html?$/i.test(name)) {
      const base = select('ul').dataset.base;
      const link = document.createElement('a');
      link.href = base + 'frame/' + item.querySelector('.file-link').href.slice(base.length);
      link.textContent = 'Open in frame';
      link.ariaDescription = name;
      item.querySelector('.file-actions').prepend(link);
      select('details').hidden = false;
    }
    const download = item.querySelector('.download-btn');
    download.ariaLabel = 'Export ' + name;
    on(download, async () => {
      const response = await send(path, 'GET');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    const remove = item.querySelector('.delete-btn');
    remove.ariaLabel = 'Delete ' + name;
    on(remove, async () => {
      if (!confirm('Delete ' + name + '?')) return;
      await send(path, 'DELETE');
      location.reload();
    });
  }
  if (!data.entries.length) select('ul').textContent = 'No files in this directory';
  if (data.parts.length) return;
  if (data.mount) {
    const button = select('.disconnect-button');
    button.hidden = false;
    on(button, async () => {
      await send('./', 'DELETE');
      location.href = '../';
    });
  } else if (data.notice && await idbKeyval.get(data.notice) && !await navigator.storage.persisted?.()) {
    select('.warning-message').hidden = false;
  }
}

// Keep the handle reachable in the outer window across Android app switches.
let mountedDirectoryHandle;

async function openFrame() {
  const status = select('[role=status]');
  try {
    const mounts = await readMounts(data.key);
    mountedDirectoryHandle = mounts.find(m => m.slug === data.slug)?.handle;
    if (!mountedDirectoryHandle) throw new Error('The folder is no longer attached.');
    const frame = document.createElement('iframe');
    frame.title = 'Mounted file';
    frame.src = data.fileUrl + location.hash;
    status.replaceWith(frame);
  } catch (error) {
    status.textContent = String(error);
  }
}

function permissionPage() {
  select('button').onclick = async () => {
    const status = select('[role=status]');
    try {
      const mounts = await readMounts(data.key);
      const { handle } = mounts.find(m => m.slug === data.slug);
      const result = await handle.requestPermission({ mode: 'readwrite' });
      if (result === 'granted') location.reload();
      else status.textContent = 'Read/write access: ' + result + '. You can try again.';
    } catch (error) {
      status.textContent = String(error);
    }
  };
}

function persistPage() {
  const button = select('button');
  const resume = () => data.next ? location.replace(data.next) : location.reload();
  button.onclick = async () => {
    button.disabled = true;
    try {
      await idbKeyval.set(data.notice, true);
      if (await navigator.storage.persist()) return resume();
      select('[role=status]').textContent = 'The browser declined persistent storage.';
    } catch (error) {
      select('[role=status]').textContent = String(error);
    }
    button.disabled = false;
    button.textContent = 'Continue without eviction protection';
    button.onclick = resume;
  };
}

switch (document.body.dataset.page) {
  case 'frame': openFrame(); break;
  case 'mounts': mountsPage(); break;
  case 'directory': directoryPage(); break;
  case 'permission': permissionPage(); break;
  case 'persist': persistPage(); break;
  case 'wiki': select('#name').textContent = data.name; break;
  case 'missing': select('#name').textContent = data.prefix; break;
}
