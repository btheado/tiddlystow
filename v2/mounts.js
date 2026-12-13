// Shared by the directory picker and the worker. Store each registry as one
// IndexedDB value so a mount name and its handle always change together.
async function editMounts(key, edit) {
  return navigator.locks.request(key, async () => {
    let mounts = await idbKeyval.get(key + '?directories');
    const previous = mounts ? [] : await idbKeyval.get(key + '?mounts') || [];
    if (!mounts) {
      // Keep bookmarked slugs, including suffixes assigned to duplicate names.
      mounts = [];
      for (const { slug } of previous) {
        const handle = await idbKeyval.get(key + '?mount:' + slug);
        if (handle) mounts.push({ slug, handle });
      }
      const legacy = await idbKeyval.get(key);
      if (legacy) addMount(mounts, legacy);
    }
    const result = edit(mounts);
    await idbKeyval.set(key + '?directories', mounts);
    // Retire the old handles only after the new registry has committed.
    if (previous.length) {
      for (const { slug } of previous) await idbKeyval.del(key + '?mount:' + slug);
      await idbKeyval.del(key + '?mounts');
      await idbKeyval.del(key + '?default-mount');
    }
    await idbKeyval.del(key);
    return result;
  });
}

function addMount(mounts, handle) {
  const base = handle.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'directory';
  let slug = base;
  for (let i = 2; mounts.some(m => m.slug === slug); i++) slug = base + '-' + i;
  mounts.push({ slug, handle });
  mounts.sort((a, b) => a.handle.name.localeCompare(b.handle.name));
}

async function readMounts(key) {
  const mounts = await idbKeyval.get(key + '?directories');
  // Import earlier storage formats under the registry lock.
  return mounts || editMounts(key, list => list);
}
