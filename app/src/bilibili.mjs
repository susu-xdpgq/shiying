import { setTimeout as delay } from 'node:timers/promises';
import { boundedPageRead, openVideoPage, proxyErrorMessage } from './page.mjs';

export function parseBilibiliUrl(url) {
  if (!['www.bilibili.com', 'bilibili.com', 'm.bilibili.com'].includes(url.hostname)) return null;
  const id = url.pathname.match(/^\/video\/(BV[0-9A-Za-z]{10})\/?$/)?.[1];
  if (!id) return null;
  const rawPage = url.searchParams.get('p') ?? '1';
  if (!/^[1-9]\d*$/.test(rawPage) || !Number.isSafeInteger(Number(rawPage))) throw new Error('B站分 P 参数必须是正整数。');
  const page = Number(rawPage);
  return { platform: 'bilibili', id, page, url: `https://www.bilibili.com/video/${id}/${page > 1 ? `?p=${page}` : ''}` };
}

export function isBilibiliMediaUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port &&
      ['.bilivideo.com', '.bilivideo.cn', '.bilivideo.net'].some(s => u.hostname.endsWith(s)) &&
      /\/upgcxcode\/.*\.(?:m4s|mp4|flv)$/.test(u.pathname);
  } catch { return false; }
}

function mediaUrls(track, cid) {
  const urls = [track.baseUrl, track.base_url, track.url, ...(track.backupUrl ?? track.backup_url ?? [])];
  return [...new Set(urls.filter(v => typeof v === 'string').map(v => v.replace(/^http:/, 'https:')))]
    .filter(v => isBilibiliMediaUrl(v) && new URL(v).pathname.split('/').includes(String(cid)))
    // Prefer the regular CDN mirrors offered in the same playback response.
    .sort((a, b) => Number(new URL(a).hostname.includes('.mcdn.')) - Number(new URL(b).hostname.includes('.mcdn.')));
}

export function selectBilibiliMedia(state, play, target, quality = 'auto') {
  const data = state?.videoData;
  if (!data || data.bvid !== target.id || state.bvid !== target.id) throw new Error('B站页面视频 ID 不匹配，已停止。');
  const part = data.pages?.find(p => Number(p.page) === target.page);
  if (!part) throw new Error('B站页面没有指定的分 P。');
  if (String(state.cid) !== String(part.cid) || Number(state.p) !== target.page) throw new Error('B站当前播放的分 P 与请求不一致。');
  if (!play || play.code !== 0 || !play.data) return null;
  const payload = play.data;
  const duration = Number(payload.timelength) / 1000;
  if (!Number.isFinite(duration) || duration <= 0 || Math.abs(duration - Number(part.duration)) > 2) {
    throw new Error('B站播放清单时长与分 P 不符，已停止。');
  }
  const group = `bilibili:${target.id}:${part.cid}`;
  const title = data.pages.length > 1 ? `${data.title} P${target.page} ${part.part ?? ''}` : data.title;
  const evidence = { title, duration, cid: part.cid, page: target.page };
  if (payload.dash) {
    // quality is the initially selected representation, not a ceiling. After
    // login the same page may expose 1080P tracks while quality still says 720P.
    // The bundled LGPL ffmpeg has no software AV1 decoder, so AV1 tracks would fail the full-decode check.
    const codecRank = v => v.codecs?.startsWith('avc1') ? 0 : 1;
    const videos = (payload.dash.video ?? []).filter(v => !v.codecs?.startsWith('av01') &&
      (quality !== '1080' || Number(v.id) === 80) && mediaUrls(v, part.cid).length)
      .sort((a, b) => Number(b.id) - Number(a.id) || codecRank(a) - codecRank(b));
    const audio = (payload.dash.audio ?? []).filter(a => a.codecs?.startsWith('mp4a') && mediaUrls(a, part.cid).length)
      .sort((a, b) => Number(b.bandwidth ?? 0) - Number(a.bandwidth ?? 0))[0];
    if (!videos.length) return null;
    if (!audio) throw new Error('B站播放清单缺少可用音轨，未生成无声视频。');
    const video = videos[0];
    return { evidence: { ...evidence, quality: Number(video.id) }, observed: [video, audio].map(t => ({ urls: mediaUrls(t, part.cid), group })) };
  }
  if (quality === '1080' && Number(payload.quality) !== 80) return null;
  if (payload.durl?.length === 1 && mediaUrls(payload.durl[0], part.cid).length) {
    return { evidence: { ...evidence, quality: Number(payload.quality) }, observed: [{ urls: mediaUrls(payload.durl[0], part.cid), group }] };
  }
  throw new Error('这个 B站视频的播放格式暂不支持，下载不了。');
}

export async function resolveBilibili(page, target, { signal, timeoutMs, onProgress, quality = 'auto' }) {
  let responsePlay;
  const listener = async response => {
    const url = new URL(response.url());
    if (!response.ok() || url.hostname !== 'api.bilibili.com' || !/^\/x\/player\/(?:wbi\/)?playurl$/.test(url.pathname)) return;
    const cid = url.searchParams.get('cid');
    try { responsePlay = { cid, play: await response.json() }; } catch {}
  };
  page.on('response', listener);
  try {
    onProgress({ phase: 'resolve', message: `正在解析 B站视频 ${target.id}（P${target.page}）…` });
    const navigation = await openVideoPage(page, target.url, 'B站视频页');
    const deadline = Date.now() + timeoutMs;
    let lastNotice = 0;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (page.isClosed()) throw new Error('浏览器窗口已关闭，任务中止。');
      const current = parseBilibiliUrl(new URL(page.url()));
      if (current && (current.id !== target.id || current.page !== target.page)) throw new Error('B站页面跳到了其他视频或分 P，已停止。');
      const snapshot = await boundedPageRead(page.evaluate(() => {
        const s = window.__INITIAL_STATE__;
        return { state: s ? { bvid: s.bvid, cid: s.cid, p: s.p, videoData: s.videoData } : null, play: window.__playinfo__,
          networkError: document.documentURI.startsWith('chrome-error:') && document.body.innerText.match(/\bERR_[A-Z_]+\b/)?.[0],
          pageTitle: document.title.trim().slice(0, 80),
          verification: /验证码|安全验证/.test(document.title) || /请完成下列验证|点击按钮进行验证/.test(document.body.innerText),
          unavailable: /视频不见了|视频已失效|稿件不可见/.test(document.body.innerText) };
      }).catch(() => null), Math.min(15000, Math.max(1, deadline - Date.now())), 'B站');
      if (snapshot?.networkError) throw new Error(proxyErrorMessage(snapshot.networkError, 'B站视频页') ?? `Chrome 无法打开 B站视频页（${snapshot.networkError}），请稍后重试。`);
      if (snapshot?.unavailable) throw new Error('B站提示该视频不可观看。');
      if (current && snapshot?.state?.videoData) {
        const play = responsePlay && String(responsePlay.cid) === String(snapshot.state.cid) ? responsePlay.play : snapshot.play;
        const resolved = selectBilibiliMedia(snapshot.state, play, target, quality);
        if (resolved) return resolved;
      }
      if (Date.now() - lastNotice > 15000) {
        let message = '等待 B站提供播放资源；如需登录或验证，请在独立浏览器中完成。';
        if (snapshot?.verification) message = 'B站当前显示验证码，请在下载器打开的 Chrome 窗口中完成验证。';
        else if (!snapshot?.state?.videoData) {
          const pageLabel = snapshot?.pageTitle ? `（${snapshot.pageTitle}）` : '';
          message = navigation && !navigation.ok() ? `B站打开视频页时返回 HTTP ${navigation.status()}，尚未取得播放资源。` : `等待 B站视频页加载${pageLabel}，尚未识别到目标视频。`;
        } else if (quality === '1080') message = '尚未取得 1080P 资源。请在独立浏览器中登录并选择普通 1080P，程序正在等待…';
        onProgress({ phase: 'resolve', message });
        lastNotice = Date.now();
      }
      await delay(500, undefined, { signal });
    }
    throw new Error(quality === '1080' ? '未取得 1080P 资源，未以低清替代。请登录并选择 1080P 后重试。' : '未能取得 B站播放资源，请确认视频可正常播放后重试。');
  } finally { page.off('response', listener); }
}
