import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { startPreview } from './preview.mjs';

export async function smoke(dist) {
  const server = await startPreview(0, dist);
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    async function check(path, expected = 200, init) {
      const res = await fetch(base + path, { redirect: 'error', ...init });
      assert.equal(res.status, expected, path);
      return res;
    }
    const ready = await (await check('/api/ready')).json();
    assert.match(ready.version, /^[a-f0-9]{8}$/);
    assert.equal(ready.configured, false);
    assert.equal(ready.receipts, false);
    const page = await (await check('/studio?view=canvas')).text();
    for (const marker of [ready.version, '九镜视频', '批量图片', 'reference-open', 'flow-bar']) {
      assert.ok(page.includes(marker), marker);
    }
    for (const file of ['studio.js','jobs.js','viewer.js','workflow.js','board.js','reference.js',
                        'style.css','studio.css','board.css','reference.css']) {
      assert.ok((await (await check('/' + file)).text()).trim(), file);
    }
    const images = ['wordmark.png'];
    for (let i = 0; i < 9; i++) {
      images.push('shot-' + i + '.webp');
      if (i < 7) images.push('ref-' + i + '.webp');
    }
    for (const file of images) {
      const res = await check('/' + file);
      assert.match(res.headers.get('content-type'), /^image\//);
      assert.ok((await res.arrayBuffer()).byteLength > 0, file);
    }
    const video = await check('/scandihome.mp4', 206, { headers: { Range: 'bytes=0-15' } });
    assert.equal(Buffer.from(await video.arrayBuffer()).toString('ascii', 4, 8), 'ftyp');
    for (const file of ['/backend/index.mjs', '/.env', '/dist/server/index.js', '/api/frame']) {
      await check(file, 404);
    }
    await check('/api/reference', 405, { method: 'POST' });
    console.log('PASS', ready.version, '页面、脚本、样图、视频分段和只读限制检查通过');
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await smoke();
