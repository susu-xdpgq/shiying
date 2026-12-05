import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Built by app/macos/prepare-runtime.sh (LGPL); in the app bundle it links to Contents/MacOS/ffmpeg.
export const ffmpegPath = fileURLToPath(new URL('../vendor/ffmpeg', import.meta.url));

export function runFfmpeg(args, { signal, timeout = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-nostdin', ...args], { signal, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), timeout);
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-32768); });
    child.on('error', err => { clearTimeout(timer); reject(err); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, stderr }); });
  });
}

export function parseProbe(stderr) {
  const time = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const size = stderr.match(/Video:.*?\b(\d{2,5})x(\d{2,5})\b/);
  return {
    duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : NaN,
    video: /Stream #.*?Video:/.test(stderr), audio: /Stream #.*?Audio:/.test(stderr),
    width: Number(size?.[1] ?? 0), height: Number(size?.[2] ?? 0),
  };
}

export async function probe(path, options = {}) {
  const result = await runFfmpeg(['-i', path], options);
  // ffmpeg's inspect-only invocation exits 1 because it has no output.
  return parseProbe(result.stderr);
}

export async function mergeAndVerify(video, audio, output, { signal } = {}) {
  // ffmpeg 9 exits 0 when -n refuses an existing output, so check it ourselves.
  if (await access(output).then(() => true, () => false)) throw new Error('音视频合并失败：输出文件已存在，未覆盖已有文件。');
  const args = ['-n', '-i', video];
  if (audio !== video) args.push('-i', audio);
  args.push('-map', '0:v:0', '-map', audio === video ? '0:a:0' : '1:a:0', '-c', 'copy', '-movflags', '+faststart', output);
  const merged = await runFfmpeg(args, { signal });
  if (merged.code !== 0) throw new Error('音视频合并失败。中间文件已保留，未覆盖已有文件。');
  const info = await probe(output, { signal });
  if (!info.video || !info.audio || !Number.isFinite(info.duration)) throw new Error('最终文件缺少音轨或画面，验收失败。');
  const decoded = await runFfmpeg(['-v', 'error', '-xerror', '-i', output, '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], { signal });
  if (decoded.code !== 0) throw new Error('文件未通过完整解码检查，不能作为成功下载交付。');
  return info;
}
