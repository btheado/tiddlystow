const { test, expect, fileRequest } = require('./fixtures');

test('serves exact byte ranges and validates If-Range', async ({ page, storage }) => {
  const url = storage.root + 'media.mp4';
  const bytes = [0, 128, 255, 7, 13, 10, 192, 42];
  const saved = await fileRequest(page, url, 'PUT', bytes);
  expect(saved.status).toBe(200);
  const tag = saved.headers.etag;
  expect(tag).toMatch(/^".+"$/);
  async function check(headers, status, body, contentRange, method = 'GET') {
    const response = await fileRequest(page, url, method, undefined, headers);
    expect(response, JSON.stringify(headers)).toMatchObject({
      status, bytes: body, headers: {
        etag: tag, 'accept-ranges': 'bytes',
        'content-length': String(method === 'HEAD' ? bytes.length : body.length),
      },
    });
    expect(response.headers['content-range']).toBe(contentRange);
  }
  await check({}, 200, bytes);
  await check({ Range: 'bytes=1-3', 'If-Range': tag }, 206, bytes.slice(1, 4), 'bytes 1-3/8');
  await check({ Range: 'bytes=-2' }, 206, bytes.slice(-2), 'bytes 6-7/8');
  await check({ Range: 'bytes=3-' }, 206, bytes.slice(3), 'bytes 3-7/8');
  await check({ Range: 'bytes=3-999' }, 206, bytes.slice(3), 'bytes 3-7/8');
  await check({ Range: 'bytes=-999' }, 206, bytes, 'bytes 0-7/8');
  for (const Range of ['bytes=8-', 'bytes=-0']) {
    await check({ Range }, 416, [], 'bytes */8');
  }
  for (const Range of ['bytes=4-2', 'bytes=-', 'bytes=1-2,5-6', 'other=2-3']) {
    await check({ Range }, 200, bytes);
  }
  for (const validator of ['"old"', 'W/' + tag]) {
    await check({ Range: 'bytes=1-3', 'If-Range': validator }, 200, bytes);
  }
  await check({ Range: 'bytes=1-3' }, 200, [], undefined, 'HEAD');
  expect((await fileRequest(page, url, 'PUT', [])).status).toBe(200);
  expect(await fileRequest(page, url, 'GET', undefined, { Range: 'bytes=0-' })).toMatchObject({
    status: 416, bytes: [], headers: { 'content-range': 'bytes */0' },
  });
});
