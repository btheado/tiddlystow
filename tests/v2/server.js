const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { once } = require('node:events');

const root = path.resolve(__dirname, '../..');
const types = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon',
};

async function startServer() {
  const server = http.createServer(async (request, response) => {
    const { pathname } = new URL(request.url, 'http://localhost');
    const file = pathname === '/v2/' ? '/v2/index.html' : pathname;
    const type = types[path.extname(file)];
    if (!type || !(file.startsWith('/v2/') || /^\/(favicon\.ico|android-chrome-\d+x\d+\.png)$/.test(file))) {
      response.writeHead(404).end();
      return;
    }
    try {
      const body = await fs.readFile(path.join(root, file));
      response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port,
    async stop() {
      if (!server.listening) return;
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}

module.exports = { startServer };
