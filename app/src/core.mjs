import { chromium } from 'playwright-core';
import { mkdir, open, writeFile, stat, copyFile, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { parseInput, videoId, isMediaUrl, mediaGroup, safeFilename, chooseTracks, completeMediaGroup, playbackTracks } from './links.mjs';
import { probe, mergeAndVerify } from './media.mjs';
import { resolveBilibili, isBilibiliMediaUrl } from './bilibili.mjs';
import { boundedPageRead, openVideoPage, proxyErrorMessage } from './page.mjs';
export { boundedPageRead } from './page.mjs';

// Shared by the Mac app, CLI and MCP server so they reuse one login.
export const dataDir = path.join(os.homedir(), 'Library', 'Application Support', 'Shiying');
export const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'Shiying');
// Must match the default folder in app/macos/Shiying.swift.
export const defaultOutputDir = path.join(os.homedir(), 'Downloads', '拾影');

export function isStalledDouyinPlayer(evidence, currentId, targetId, hasMedia) {
  return Boolean(currentId && currentId === targetId && evidence?.loading && !hasMedia &&
    !evidence.title && evidence.videoCount === 0 && !evidence.unavailable &&
    !evidence.verification && !evidence.loginPrompt);
}

// A media transfer stops only after this long without any bytes, so large files on slow links still finish.
export const mediaIdleTimeoutMs = 30000;

export async function downloadTrack(url, destination, { signal, onProgress, referer, userAgent, validateUrl = isMediaUrl, idleTimeoutMs = mediaIdleTimeoutMs }) {
  // Only signed media URLs observed in this browser run reach this function.
  const idle = new AbortController();
  let timer;
  const keepAlive = () => { clearTimeout(timer); timer = setTimeout(() => idle.abort(), idleTimeoutMs); };
  const stalled = () => new Error(`媒体连续 ${Math.round(idleTimeoutMs / 1000)} 秒没有收到数据，已停止，请重试以重新解析地址。`);
  keepAlive();
  try {
    let response;
    try {
      response = await fetch(url, {
        headers: { Referer: referer, 'User-Agent': userAgent },
        signal: AbortSignal.any([signal, idle.signal]),
      });
    } catch {
      if (idle.signal.aborted && !signal.aborted) throw stalled();
      throw new Error('媒体连接失败，请重试以重新解析地址。');
    }
    // Only waiting for the network counts as idle, not opening or writing the file on a slow disk.
    clearTimeout(timer);
    if (!response.ok) throw new Error(`媒体服务器返回 HTTP ${response.status}，请重新解析后重试。`);
    if (!validateUrl(response.url)) throw new Error('媒体重定向到了不支持的域名，已停止。');
    const length = Number(response.headers.get('content-length'));
    const maxBytes = 1024 ** 3;
    if (length > maxBytes) throw new Error('这个视频太大，画面或声音文件超过了 1 GB，暂时下载不了。');
    const file = await open(destination, 'wx', 0o600);
    let received = 0;
    let lastNotice = 0;
    try {
      keepAlive();
      for await (const chunk of response.body) {
        clearTimeout(timer);
        signal.throwIfAborted();
        received += chunk.length;
        if (received > maxBytes) throw new Error('这个视频太大，画面或声音文件超过了 1 GB，已停止下载。');
        let written = 0;
        while (written < chunk.length) {
          const result = await file.write(chunk, written, chunk.length - written);
          if (!result.bytesWritten) throw new Error('文件写入失败：未能继续写入媒体数据。');
          written += result.bytesWritten;
        }
        if (Date.now() - lastNotice > 1000) {
          onProgress({ phase: 'download', message: `已接收 ${(received / 1e6).toFixed(1)} MB`, bytes: received, totalBytes: length || null });
          lastNotice = Date.now();
        }
        keepAlive();
      }
    } catch (error) {
      if (idle.signal.aborted && !signal.aborted) throw stalled();
      throw error;
    } finally { await file.close(); }
    if (length && received !== length) throw new Error('媒体传输不完整，已停止，不生成成功结果。');
    onProgress({ phase: 'download', message: `已接收 ${(received / 1e6).toFixed(1)} MB`, bytes: received, totalBytes: length || received });
    return received;
  } finally {
    clearTimeout(timer);
    // Drops a response we stopped reading (HTTP error, wrong host, too large); left open, it keeps the process alive.
    idle.abort();
  }
}

// Copies the verified file out, writes its summary, then removes this run's folder.
// Cancelling no longer applies from here on: the video is finished and is reported as such.
// Anything failing before the summary is written leaves the folder for diagnosis; a failed
// cleanup leaves it as before and must not turn a finished download into an error.
export async function deliver(runDir, verifiedPath, output, describe) {
  // COPYFILE_EXCL refuses an existing destination, including on another volume.
  await copyFile(verifiedPath, output, constants.COPYFILE_EXCL);
  const result = describe((await stat(output)).size);
  await writeFile(output + '.json', JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await rm(runDir, { recursive: true, force: true }).catch(() => {});
  return result;
}

export async function download(input, { outputDir = defaultOutputDir, timeoutMs = 120000,
  signal = new AbortController().signal, onProgress = () => {}, headless = false, quality = 'auto' } = {}) {
  const target = parseInput(input);
  if (!['auto', '1080'].includes(quality)) throw new Error('清晰度仅支持 auto 或 1080。');
  if (quality !== 'auto' && target.platform !== 'bilibili') throw new Error('指定 1080P 当前仅用于 B站。');
  const jobId = `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID().slice(0, 8)}`;
  const runDir = path.join(cacheDir, 'runs', jobId);
  const profileDir = path.join(dataDir, 'browser-profile');
  await mkdir(runDir, { recursive: true, mode: 0o700 });
  await mkdir(profileDir, { recursive: true, mode: 0o700 });
  await mkdir(outputDir, { recursive: true });
  let context;
  const closeBrowser = () => { context?.close().catch(() => {}); };
  signal.addEventListener('abort', closeBrowser, { once: true });
  try {
    signal.throwIfAborted();
    onProgress({ phase: 'browser', message: '正在打开独立 Chrome 窗口；如网站要求登录或验证，请在窗口中自行完成。' });
    try {
      context = await chromium.launchPersistentContext(profileDir, {
        channel: 'chrome', headless, chromiumSandbox: true,
        ...(target.platform !== 'bilibili' ? { ignoreDefaultArgs: ['--enable-automation'] } : {}),
        viewport: { width: 1280, height: 850 }, locale: 'zh-CN',
        acceptDownloads: false,
      });
    } catch {
      throw new Error('无法启动 Chrome。请确认已安装 Chrome，且没有另一个下载任务占用本程序的浏览器。');
    }
    signal.throwIfAborted();
    const page = context.pages()[0] ?? await context.newPage();
    let evidence, observed;
    if (target.platform === 'bilibili') {
      ({ evidence, observed } = await resolveBilibili(page, target, { signal, timeoutMs, onProgress, quality }));
    } else {
      // The short link already navigates to the player and can start loading media.
      // Observe before that navigation, and retain these responses through resolution.
      const candidates = new Map();
      let lastCandidateAt = 0;
      const failedRequests = new Map();
      const pageErrors = [];
      const responseCounts = new Map();
      let manifestTracks = null;
      let scriptProxyError = null;
      page.on('pageerror', error => {
        if (pageErrors.length < 8) pageErrors.push(String(error.name).slice(0, 80));
      });
      page.on('response', response => {
        let host = 'unknown';
        try { host = new URL(response.url()).hostname; } catch {}
        const key = `${host} ${response.status()}`;
        responseCounts.set(key, (responseCounts.get(key) ?? 0) + 1);
      });
      page.on('response', async response => {
        try {
          if (new URL(response.url()).pathname !== '/aweme/v1/web/aweme/detail/') return;
          const data = await response.json();
          const expectedId = target.id ?? videoId(page.url());
          const tracks = expectedId ? playbackTracks(data, expectedId) : null;
          if (tracks) manifestTracks = tracks;
        } catch {}
      });
      page.on('requestfailed', request => {
        const code = request.failure()?.errorText?.match(/net::ERR_[A-Z_]+/)?.[0] ?? 'request_failed';
        let host = 'unknown';
        try { host = new URL(request.url()).hostname; } catch {}
        if (request.resourceType() === 'script' && host.endsWith('.douyinstatic.com')) {
          const message = proxyErrorMessage(code, `抖音播放器脚本（${host}）`);
          if (message) scriptProxyError = message;
        }
        const key = `${host} ${request.resourceType()} ${code}`;
        failedRequests.set(key, (failedRequests.get(key) ?? 0) + 1);
      });
      page.on('response', response => {
        if (!response.ok() || !isMediaUrl(response.url())) return;
        const url = response.url();
        const key = new URL(url).origin + new URL(url).pathname;
        if (!candidates.has(key) && candidates.size < 16) {
          candidates.set(key, { url, group: mediaGroup(url) });
          lastCandidateAt = Date.now();
        }
      });
      if (!target.id) {
        onProgress({ phase: 'resolve', message: '正在展开分享短链接…' });
        await openVideoPage(page, target.url, '抖音分享页');
        target.id = videoId(page.url());
        if (!target.id) throw new Error('短链接未能展开为视频页，请复制浏览器中的抖音 /video/ 链接重试。');
        target.url = `https://www.douyin.com/video/${target.id}`;
      }
      onProgress({ phase: 'resolve', message: `正在解析抖音视频 ${target.id}…` });
      if (page.url() !== target.url) {
        await openVideoPage(page, target.url, '抖音视频页');
      }
      const deadline = Date.now() + timeoutMs;
      let firstReady = 0;
      let lastUpdate = Date.now();
      let stalledSince = 0;
      let refreshed = false;
      while (Date.now() < deadline) {
        signal.throwIfAborted();
        if (page.isClosed()) throw new Error('浏览器窗口已关闭，任务中止。');
        const currentId = videoId(page.url());
        if (currentId && currentId !== target.id) throw new Error('网页跳到了其他视频，已停止，避免下载错误内容。');
        evidence = await boundedPageRead(page.evaluate(() => {
          const videos = [...document.querySelectorAll('video')];
          const video = videos.find(v => v.duration > 0 && v.readyState >= 2);
          return {
            title: document.querySelector('h1')?.textContent?.trim() || '',
            duration: video?.duration ?? 0, width: video?.videoWidth ?? 0, height: video?.videoHeight ?? 0,
            unavailable: /你要观看的视频不存在|视频已删除|暂时无法观看/.test(document.body.innerText),
            verification: /请完成下列验证|拖动滑块完成拼图/.test(document.body.innerText),
            pageTitle: document.title, readyState: document.readyState,
            videoCount: videos.length, textLength: document.body.innerText.length,
            loginPrompt: /登录后免费畅享高清视频|扫码登录/.test(document.body.innerText),
            loading: /视频数据加载中/.test(document.body.innerText),
          };
        }).catch(() => null), Math.min(8000, Math.max(1, deadline - Date.now())));
        if (evidence?.unavailable) throw new Error('当前页面提示视频不存在或不可观看；未下载推荐视频。');
        if (isStalledDouyinPlayer(evidence, currentId, target.id, candidates.size || manifestTracks)) {
          if (!stalledSince) stalledSince = Date.now();
          if (!refreshed && Date.now() - stalledSince >= 20000) {
            refreshed = true;
            stalledSince = 0;
            onProgress({ phase: 'resolve', message: '抖音视频页一直在加载，正在刷新该视频页并重试…' });
            await page.reload({ waitUntil: 'domcontentloaded', timeout: Math.min(30000, Math.max(1, deadline - Date.now())) }).catch(() => {});
            continue;
          }
          if (refreshed && Date.now() - stalledSince >= 60000) {
            throw new Error(scriptProxyError ?? '抖音视频页刷新后仍停在加载中，未返回播放器或媒体资源。请稍后重试。');
          }
        } else { stalledSince = 0; }
        if (Date.now() - lastUpdate > 15000) {
          let hint = evidence?.loading ? '抖音页面仍在加载视频数据。' : '';
          if (evidence?.verification) hint = '请在下载器打开的 Chrome 中完成网站验证。';
          else if (evidence?.loginPrompt) hint = '当前播放窗口提示登录，请在该窗口扫码。';
          else if (scriptProxyError && isStalledDouyinPlayer(evidence, currentId, target.id, candidates.size || manifestTracks)) hint = scriptProxyError;
          await writeFile(path.join(runDir, 'resolution-diagnostics.json'), JSON.stringify({
            videoId: target.id, pageVideoId: videoId(page.url()), mediaCount: candidates.size,
            evidence, failedRequests: Object.fromEntries(failedRequests),
            pageErrors, responseCounts: Object.fromEntries(responseCounts),
            manifestTrackCount: manifestTracks?.length ?? 0,
            mediaSummary: [...candidates.values()].map(candidate => ({
              kind: new URL(candidate.url).pathname.match(/\/media-([^/]+)\/?$/)?.[1] ?? 'combined',
              group: createHash('sha256').update(candidate.group).digest('hex').slice(0, 12),
            })),
          }, null, 2), { mode: 0o600 });
          onProgress({ phase: 'resolve', message: `等待页面播放：${evidence?.title ? '已识别标题' : '尚未识别标题'}，已观察到 ${candidates.size} 个媒体资源。${hint}` });
          lastUpdate = Date.now();
        }
        const readyGroup = manifestTracks ?? completeMediaGroup(candidates.values());
        if (evidence?.title && evidence.duration > 0 && readyGroup) {
          if (!firstReady) firstReady = Date.now();
          if (Date.now() - Math.max(firstReady, lastCandidateAt) > 6000) break;
        }
        // A normal play action only; no captcha solving, cookie export, or signature emulation.
        if (!firstReady) await page.locator('video').first().evaluate(v => { v.muted = true; void v.play().catch(() => {}); }, undefined, { timeout: 1500 }).catch(() => {});
        await delay(500, undefined, { signal });
      }
      if (!evidence?.title || !evidence.duration || (!candidates.size && !manifestTracks)) {
        if (scriptProxyError && isStalledDouyinPlayer(evidence, videoId(page.url()), target.id, candidates.size || manifestTracks)) throw new Error(scriptProxyError);
        throw new Error('未能取得目标视频的播放资源。可能需要登录、手动验证，或当前网络无法播放。请重试，并在独立浏览器里完成网站提示。');
      }
      observed = manifestTracks ?? completeMediaGroup(candidates.values());
      if (!observed) throw new Error('页面只提供了部分音视频资源，尚未收齐同一视频的画面和声音，请在播放窗口确认视频能够播放后重试。');
    }
    const userAgent = await page.evaluate(() => navigator.userAgent);
    onProgress({ phase: 'resolved', message: `已识别：${evidence.title}（${evidence.duration.toFixed(1)} 秒）`, title: evidence.title, duration: evidence.duration });
    const tracks = [];
    for (const [i, candidate] of observed.entries()) {
      signal.throwIfAborted();
      let destination;
      onProgress({ phase: 'download', message: `下载媒体 ${i + 1}/${observed.length}…`, trackIndex: i + 1, trackCount: observed.length, bytes: 0 });
      const urls = candidate.urls ?? [candidate.url];
      for (const [attempt, url] of urls.entries()) {
        destination = path.join(runDir, `track-${i}-${attempt}.mp4`);
        try {
          await downloadTrack(url, destination, { signal, onProgress: event => onProgress({ ...event, trackIndex: i + 1, trackCount: observed.length }), referer: target.url, userAgent,
            validateUrl: target.platform === 'bilibili' ? isBilibiliMediaUrl : isMediaUrl });
          break;
        } catch (error) {
          signal.throwIfAborted();
          if (attempt === urls.length - 1) throw error;
          onProgress({ phase: 'download', message: '当前媒体节点未完成传输，尝试页面提供的备用节点…' });
        }
      }
      tracks.push({ ...await probe(destination, { signal }), path: destination, group: candidate.group });
    }
    const chosen = chooseTracks(tracks, evidence.duration);
    const temporaryOutput = path.join(runDir, 'verified.mp4');
    onProgress({ phase: 'verify', message: '正在合并音视频并检查整段文件…' });
    const verified = await mergeAndVerify(chosen.video.path, chosen.audio.path, temporaryOutput, { signal });
    if (Math.abs(verified.duration - evidence.duration) > 2) throw new Error('最终视频时长与页面不符，未交付该文件。');
    const finalName = `${safeFilename(evidence.title)}-${target.id}-${jobId.slice(-8)}.mp4`;
    const output = path.join(outputDir, finalName);
    signal.throwIfAborted();
    const result = await deliver(runDir, temporaryOutput, output, bytes => ({ platform: target.platform ?? 'douyin', page: target.page ?? 1,
      ...(evidence.cid ? { cid: evidence.cid, quality: evidence.quality } : {}), videoId: target.id, title: evidence.title, sourcePage: target.url, output,
      duration: verified.duration, width: verified.width, height: verified.height,
      hasAudio: verified.audio, bytes, fullDecodePassed: true,
      completedAt: new Date().toISOString(), engine: 'chrome-observed-media+project-ffmpeg' }));
    onProgress({ phase: 'complete', message: `下载完成：${output}`, result });
    return result;
  } catch (error) {
    if (signal.aborted) throw new Error('已取消。中间文件已保留，已有文件未被覆盖。');
    throw error;
  } finally {
    signal.removeEventListener('abort', closeBrowser);
    await context?.close().catch(() => {});
  }
}
