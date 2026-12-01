import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { download } from './core.mjs';

export function validateRequest(value) {
  if (!value || typeof value.input !== 'string' || !value.input.trim() || value.input.length > 16384) {
    throw new Error('请先粘贴视频链接或分享文字。');
  }
  if (!['auto', '1080'].includes(value.quality)) throw new Error('请选择当前可用画质或 1080P。');
  if (typeof value.outputDir !== 'string' || !path.isAbsolute(value.outputDir) || value.outputDir.includes('\0')) {
    throw new Error('请选择有效的保存文件夹。');
  }
  return { input: value.input, quality: value.quality, outputDir: value.outputDir };
}

export function runWorker() {
  const controller = new AbortController();
  const send = event => process.stdout.write(JSON.stringify(event) + '\n');
  let started = false;
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const cancel = () => { controller.abort(); if (!started) rl.close(); };
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  rl.once('line', async line => {
    started = true;
    rl.close();
    try {
      let raw;
      try { raw = JSON.parse(line); } catch { throw new Error('下载请求格式不正确。'); }
      const request = validateRequest(raw);
      const result = await download(request.input, {
        quality: request.quality, outputDir: request.outputDir, timeoutMs: 600000,
        signal: controller.signal,
        onProgress: event => { if (event.phase !== 'complete') send({ type: 'progress', ...event }); },
      });
      send({ type: 'result', result });
    } catch (error) {
      send({ type: controller.signal.aborted ? 'cancelled' : 'error',
        message: controller.signal.aborted ? '已取消下载，可以重试。' : error.message });
      process.exitCode = controller.signal.aborted ? 130 : 1;
    }
  });
  rl.once('close', () => {
    if (!started) {
      send({ type: controller.signal.aborted ? 'cancelled' : 'error', message: controller.signal.aborted ? '已取消下载。' : '没有收到下载请求。' });
      process.exitCode = controller.signal.aborted ? 130 : 1;
    }
  });
  send({ type: 'ready' });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) runWorker();
