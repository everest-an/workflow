import { createHash } from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { downloadFile, downloadWithRetry, sha256File } from '../../electron/local-model/manager';

const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    try { await fn?.(); } catch { /* ignore */ }
  }
});

async function withServer(handler: http.RequestListener): Promise<{ url: string; requests: http.IncomingMessage[] }> {
  const requests: http.IncomingMessage[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req);
    handler(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  cleanups.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return { url: `http://127.0.0.1:${port}/file.bin`, requests };
}

function tmpFile(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-download-test-'));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, name);
}

const PAYLOAD = Buffer.from('GGUF' + '0123456789abcdef'.repeat(512));
const PAYLOAD_SHA = createHash('sha256').update(PAYLOAD).digest('hex');

describe('local model downloads', () => {
  it('writes the file and reports final progress', async () => {
    const { url } = await withServer((_req, res) => {
      res.writeHead(200, { 'Content-Length': PAYLOAD.length });
      res.end(PAYLOAD);
    });
    const dest = tmpFile('model.gguf');
    let lastReceived = 0;
    await downloadWithRetry(url, dest, (received) => { lastReceived = received; });
    expect(fs.readFileSync(dest).equals(PAYLOAD)).toBe(true);
    expect(lastReceived).toBe(PAYLOAD.length);
    expect(await sha256File(dest)).toBe(PAYLOAD_SHA);
  });

  it('restarts from zero when a 206 response has a mismatched Content-Range', async () => {
    const { url } = await withServer((req, res) => {
      const range = req.headers.range;
      if (range) {
        // Deliberately lie about the range start so a naive append would corrupt the file.
        res.writeHead(206, {
          'Content-Range': `bytes 0-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
          'Content-Length': PAYLOAD.length,
        });
        res.end(PAYLOAD);
        return;
      }
      res.writeHead(200, { 'Content-Length': PAYLOAD.length });
      res.end(PAYLOAD);
    });
    const dest = tmpFile('resume.gguf');
    fs.writeFileSync(`${dest}.part`, 'stale-bytes');
    await downloadFile(url, dest);
    expect(fs.readFileSync(dest).equals(PAYLOAD)).toBe(true);
    expect(fs.existsSync(`${dest}.part`)).toBe(false);
  });

  it('resumes a genuine partial download when Content-Range matches', async () => {
    const start = 128;
    const { url } = await withServer((req, res) => {
      const range = req.headers.range;
      if (range === `bytes=${start}-`) {
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${PAYLOAD.length - 1}/${PAYLOAD.length}`,
          'Content-Length': PAYLOAD.length - start,
        });
        res.end(PAYLOAD.subarray(start));
        return;
      }
      res.writeHead(200, { 'Content-Length': PAYLOAD.length });
      res.end(PAYLOAD);
    });
    const dest = tmpFile('resumed.gguf');
    fs.writeFileSync(`${dest}.part`, PAYLOAD.subarray(0, start));
    await downloadFile(url, dest);
    expect(fs.readFileSync(dest).equals(PAYLOAD)).toBe(true);
  });

  it('re-downloads when the first response fails checksum verification', async () => {
    let count = 0;
    const goodSha = createHash('sha256').update(PAYLOAD).digest('hex');
    const { url, requests } = await withServer((_req, res) => {
      count++;
      const body = count === 1 ? Buffer.from('GGUFcorrupted'.repeat(200)) : PAYLOAD;
      res.writeHead(200, { 'Content-Length': body.length });
      res.end(body);
    });
    const dest = tmpFile('verified.gguf');
    await downloadWithRetry(url, dest, undefined, { sha256: goodSha, requireGguf: true });
    expect(requests.length).toBe(2);
    expect(fs.readFileSync(dest).equals(PAYLOAD)).toBe(true);
  }, 15_000);

  it('rejects a file whose checksum never matches', async () => {
    const { url } = await withServer((_req, res) => {
      const body = Buffer.from('GGUFwrong');
      res.writeHead(200, { 'Content-Length': body.length });
      res.end(body);
    });
    const dest = tmpFile('bad.gguf');
    await expect(
      downloadWithRetry(url, dest, undefined, { sha256: PAYLOAD_SHA, requireGguf: true }),
    ).rejects.toThrow(/checksum mismatch/);
    expect(fs.existsSync(dest)).toBe(false);
  }, 20_000);
});
