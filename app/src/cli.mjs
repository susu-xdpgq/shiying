import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import path from 'node:path';
import { download } from './core.mjs';

const controller = new AbortController();
process.once('SIGINT', () => controller.abort());
process.once('SIGTERM', () => controller.abort());

async function main() {
  const { values } = parseArgs({ options: {
    quality: { type: 'string', default: 'auto' }, url: { type: 'string' }, output: { type: 'string' },
    headless: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
    timeout: { type: 'string', default: '120' },
  } });
  if (values.help) {
    console.log('用法：npm start -- --url "抖音分享文字或 B站 BV 链接" [--output 目录] [--timeout 120] [--quality auto|1080]\n不传 --url 时可交互粘贴。Ctrl+C 取消。当前支持抖音和 B站普通视频。');
    return;
  }
  const timeoutMs = Number(values.timeout) * 1000;
  if (!Number.isFinite(timeoutMs) || timeoutMs < 10000 || timeoutMs > 600000) throw new Error('--timeout 必须是 10 到 600 秒。');
  let input = values.url;
  if (!input) {
    const rl = createInterface({ input: stdin, output: stdout });
    try { input = await rl.question('粘贴抖音分享文字或 B站 BV 链接，然后回车：\n> ', { signal: controller.signal }); }
    finally { rl.close(); }
  }
  const result = await download(input, { signal: controller.signal, timeoutMs, headless: values.headless, quality: values.quality,
    ...(values.output ? { outputDir: path.resolve(values.output) } : {}),
    onProgress: event => console.log(event.message),
  });
  console.log(`验证通过：${result.width}×${result.height}，${result.duration.toFixed(2)} 秒，含音轨，${(result.bytes / 1e6).toFixed(1)} MB。`);
}
main().catch(error => {
  // Never dump underlying network exceptions containing signed URLs or browser cookies.
  console.error(`下载失败：${error.name === 'AbortError' ? '已取消' : error.message}`);
  process.exitCode = 1;
});
