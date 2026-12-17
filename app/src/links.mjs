import { parseBilibiliUrl } from './bilibili.mjs';

export function parseInput(text) {
  const matches = String(text).match(/https?:\/\/[^\s<>"\u3000]+/g) ?? [];
  for (const raw of matches) {
    let url;
    try { url = new URL(raw.replace(/[)\]，。！；、]+$/u, '')); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) continue;
    const bilibili = parseBilibiliUrl(url);
    if (bilibili) return bilibili;
    if (!['v.douyin.com', 'www.douyin.com', 'douyin.com', 'www.iesdouyin.com'].includes(url.hostname)) continue;
    const id = videoId(url.href);
    if (id) return { url: `https://www.douyin.com/video/${id}`, id };
    if (url.hostname === 'v.douyin.com' && /^\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) {
      return { url: `${url.origin}${url.pathname}`, id: null };
    }
  }
  throw new Error('没找到能下载的视频链接。请粘贴抖音分享文字，或带 BV 号的 B站视频网址。手机 B站分享的 b23.tv 短链，请先用浏览器打开，再复制地址栏里的网址。直播和合集暂不支持。');
}

export function videoId(url) {
  try {
    const u = new URL(url);
    if (!['www.douyin.com', 'douyin.com', 'www.iesdouyin.com'].includes(u.hostname)) return null;
    return u.pathname.match(/\/(?:share\/)?video\/(\d+)(?:\/|$)/)?.[1] ?? null;
  } catch { return null; }
}

export function safeFilename(title) {
  return String(title).normalize('NFC').replace(/[\x00-\x1f<>:"/\\|?*]/g, '_')
    .replace(/\s+/g, ' ').replace(/[. ]+$/g, '').slice(0, 64) || '抖音视频';
}

export function isMediaUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password &&
      (u.hostname.endsWith('.douyinvod.com') || u.hostname.endsWith('.douyinvod.com.cn')) &&
      /\/video\//.test(u.pathname);
  } catch { return false; }
}

export function mediaGroup(url) {
  const path = new URL(url).pathname;
  // Strip signed prefixes; adaptive encodings can still use different asset paths.
  return (path.match(/\/video\/(.*?)(?:\/media-(?:audio|video)[^/]*\/?)?$/)?.[1] ?? path).replace(/\/+$/, '');
}

export function playbackTracks(data, expectedId) {
  const detail = data?.aweme_detail;
  if (String(detail?.aweme_id) !== expectedId || !detail?.video) return null;
  const video = detail.video;
  const address = [video.play_addr, video.play_addr_h264, video.play_addr_265]
    .find(value => value?.url_list?.some(url => typeof url === 'string' && isMediaUrl(url)));
  if (!address) return null;
  const urls = address.url_list.filter(url => typeof url === 'string' && isMediaUrl(url));
  const group = `douyin:${expectedId}`;
  const tracks = [{url: urls[0], urls, group}];
  function findAudio(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 8) return null;
    const list = value.url_list?.filter?.(url => typeof url === 'string' && isMediaUrl(url));
    if (list?.length) return list;
    for (const child of Object.values(value)) {
      const found = findAudio(child, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const audioUrls = findAudio(video.bit_rate_audio) ?? findAudio(video.audio);
  if (audioUrls && !audioUrls.some(url => urls.includes(url))) tracks.push({url: audioUrls[0], urls: audioUrls, group});
  return tracks;
}

export function completeMediaGroup(candidates) {
  const groups = new Map();
  for (const candidate of candidates) {
    const key = candidate.group;
    const group = groups.get(key) ?? [];
    group.push(candidate);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const kinds = group.map(c => new URL(c.url).pathname.match(/\/media-(audio|video)[^/]*\/?$/)?.[1] ?? 'combined');
    if (kinds.includes('combined') || (kinds.includes('video') && kinds.includes('audio'))) return group;
  }
  return null;
}

export function chooseTracks(tracks, expectedDuration) {
  const matching = tracks.filter(t => Number.isFinite(t.duration) &&
    Math.abs(t.duration - expectedDuration) <= Math.max(2, expectedDuration * .01));
  const combined = matching.find(t => t.video && t.audio);
  if (combined) return { video: combined, audio: combined };
  for (const video of matching.filter(t => t.video).sort((a, b) => b.width * b.height - a.width * a.height)) {
    const audio = matching.find(t => t.audio && t.group === video.group && Math.abs(t.duration - video.duration) <= 2);
    if (audio) return { video, audio };
  }
  throw new Error('未获得时长匹配的完整音视频。已保留本次中间文件，不会把无声视频当作成功结果。');
}
