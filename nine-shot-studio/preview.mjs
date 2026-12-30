// Local, read-only preview. Only built UI pages, public samples and readiness
// are available. No environment variables or storage bindings are passed in.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';

const host = '127.0.0.1';
const types = { png: 'image/png', webp: 'image/webp', mp4: 'video/mp4' };

function sendMedia(req, res, bytes, type) {
  res.setHeader('Content-Type', type);
  res.setHeader('Accept-Ranges', 'bytes');
  const size = bytes.length;
  const match = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (match && req.method === 'GET') {
    const start = Number(match[1]);
    const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
      return;
    }
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    bytes = bytes.subarray(start, end + 1);
  }
  res.setHeader('Content-Length', bytes.length);
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

export async function startPreview(port = 4173, dist = new URL('./dist/', import.meta.url)) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Invalid port');
  const { default: worker } = await import(new URL('server/index.js', dist));
  const server = createServer(async (req, res) => {
    try {
      const authority = host + ':' + server.address().port;
      if (req.headers.host !== authority) return res.writeHead(403).end();
      if (!['GET', 'HEAD'].includes(req.method)) {
        return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'");
      // Only exact, flat asset names are mapped to the file system.
      const path = req.url.split('?')[0];
      if (/^\/(wordmark\.png|ref-[0-6]\.webp|shot-[0-8]\.webp|scandihome\.mp4)$/.test(path)) {
        const bytes = readFileSync(new URL('client' + path, dist));
        return sendMedia(req, res, bytes, types[path.split('.').pop()]);
      }
      if (path.startsWith('/api/') && path !== '/api/ready') return res.writeHead(404).end();
      const response = await worker.fetch(new Request('http://' + authority + path), {});
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(port, host);
  await once(server, 'listening');
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const server = await startPreview(Number(process.argv[2] ?? 4173));
  console.log(`本机预览 http://${host}:${server.address().port}/studio?view=canvas`);
  console.log('模型调用已关闭。可查看示例和编辑本机草稿。按 Ctrl+C 退出。');
}
