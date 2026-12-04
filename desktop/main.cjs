const { app, BrowserWindow } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { handleRelay } = require('../server/index.cjs');

const DIST = path.join(__dirname, '..', 'dist');
const PORT = 41738;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mjs': 'text/javascript; charset=utf-8'
};

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (request, response) => {
      const requestPath = decodeURIComponent((request.url || '/').split('?')[0]);
      const requestUrl = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`);
      if (request.method === 'GET' && requestPath === '/api/health') {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(JSON.stringify({ ok: true, service: 'gmp-jobpilot-desktop-relay' }));
        return;
      }
      if (request.method === 'GET' && requestPath.startsWith('/api/relay/')) {
        try {
          const payload = await handleRelay(requestUrl);
          if (!payload) {
            response.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
            response.end(JSON.stringify({ error: 'Unknown relay source' }));
            return;
          }
          response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          response.end(JSON.stringify(payload));
        } catch (error) {
          response.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
          response.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Upstream relay failed' }));
        }
        return;
      }
      const relative = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '');
      let filePath = path.join(DIST, relative);
      if (!filePath.startsWith(DIST)) {
        response.writeHead(403);
        response.end('Forbidden');
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) filePath = path.join(DIST, 'index.html');
      const extension = path.extname(filePath).toLowerCase();
      response.setHeader('Content-Type', MIME[extension] || 'application/octet-stream');
      response.setHeader('Cache-Control', extension === '.html' ? 'no-store' : 'public, max-age=31536000, immutable');
      fs.createReadStream(filePath).pipe(response);
    });
    server.once('error', reject);
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

async function createWindow() {
  const server = await startStaticServer();
  const window = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1050,
    minHeight: 700,
    title: 'gmp JobPilot',
    backgroundColor: '#f6f2ea',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  window.on('closed', () => server.close());
  await window.loadURL(`http://127.0.0.1:${PORT}/`);
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
