import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInput } from '../src/links.mjs';
import { isBilibiliMediaUrl, resolveBilibili, selectBilibiliMedia } from '../src/bilibili.mjs';

const target = { id: 'BV13rJX69E6W', page: 1 };
const state = { bvid: target.id, cid: 12345, p: 1, videoData: {
  bvid: target.id, title: '测试视频', pages: [{ page: 1, cid: 12345, duration: 214 }],
} };
const url = (file, cid = 12345) => `https://upos-example.bilivideo.com/upgcxcode/45/23/${cid}/${file}.m4s`;
const play = { code: 0, data: { quality: 32, timelength: 213824, dash: {
  video: [{ id: 32, codecs: 'avc1', baseUrl: url('video'), width: 852, height: 480 }],
  audio: [{ id: 30280, codecs: 'mp4a.40.2', baseUrl: url('audio'), bandwidth: 192000 }],
} } };
const clone = value => structuredClone(value);

test('B站页面读取无响应时按期限报错', async () => {
  const url = `https://www.bilibili.com/video/${target.id}/`;
  const page = { on() {}, off() {}, isClosed: () => false, url: () => url,
    goto: async () => null, evaluate: () => new Promise(() => {}) };
  await assert.rejects(resolveBilibili(page, { ...target, url }, {
    signal: new AbortController().signal, timeoutMs: 40, onProgress() {},
  }), /B站播放页面长时间没有响应/);
});

test('未进入 B站播放器时，区分网页验证码、HTTP 错误和等待画质', async () => {
  const url = `https://www.bilibili.com/video/${target.id}/`;
  for (const [snapshot, status, hint] of [
    [{ verification: true }, 412, /验证码/], [{}, 412, /HTTP 412/],
    [{}, 200, /视频页加载/], [{ state }, 200, /1080P 资源/],
  ]) {
    const controller = new AbortController();
    const page = { on() {}, off() {}, isClosed: () => false, url: () => url,
      goto: async () => ({ ok: () => status === 200, status: () => status }), evaluate: async () => snapshot };
    let message;
    await assert.rejects(resolveBilibili(page, { ...target, url }, {
      signal: controller.signal, quality: '1080', timeoutMs: 1000, onProgress(event) {
        if (event.message.startsWith('正在解析')) return;
        message = event.message;
        controller.abort();
      },
    }), { name: 'AbortError' });
    assert.match(message, hint);
  }
});

test('B站分享链接保留分 P，移除时间和跟踪参数', () => {
  assert.deepEqual(parseInput('[视频](https://www.bilibili.com/video/BV13rJX69E6W?t=1.4)'), {
    ...target, platform: 'bilibili', url: 'https://www.bilibili.com/video/BV13rJX69E6W/',
  });
  assert.equal(parseInput('https://m.bilibili.com/video/BV13rJX69E6W?p=2&t=3').url,
    'https://www.bilibili.com/video/BV13rJX69E6W/?p=2');
  for (const value of ['0', '-1', '1.5', 'abc', '9007199254740992']) {
    assert.throws(() => parseInput(`https://www.bilibili.com/video/BV13rJX69E6W?p=${value}`));
  }
  for (const value of ['https://www.bilibili.com.evil.example/video/BV13rJX69E6W',
    'https://u:p@www.bilibili.com/video/BV13rJX69E6W', 'https://www.bilibili.com:8443/video/BV13rJX69E6W']) {
    assert.throws(() => parseInput(value));
  }
});

test('B站 CDN 域名、路径及凭证限制', () => {
  assert.equal(isBilibiliMediaUrl(url('video')), true);
  for (const value of ['https://bilivideo.com.evil.test/upgcxcode/v.m4s', 'http://upos-example.bilivideo.com/upgcxcode/v.m4s',
    'https://user@upos-example.bilivideo.com/upgcxcode/v.m4s', 'https://upos-example.bilivideo.com/other/v.m4s']) {
    assert.equal(isBilibiliMediaUrl(value), false);
  }
});

test('音视频资源绑定目标 BV 和 CID，拒绝错误分 P 或时长', () => {
  const result = selectBilibiliMedia(state, play, target);
  assert.equal(result.evidence.duration, 213.824);
  assert.equal(result.observed.length, 2);
  assert.equal(result.observed[0].group, result.observed[1].group);
  assert.throws(() => selectBilibiliMedia({ ...state, bvid: 'BVother' }, play, target), /ID/);
  assert.throws(() => selectBilibiliMedia({ ...state, cid: 999 }, play, target), /分 P/);
  assert.throws(() => selectBilibiliMedia(state, play, { ...target, page: 2 }), /分 P/);
  const bad = clone(play); bad.data.timelength = 5000;
  assert.throws(() => selectBilibiliMedia(state, bad, target), /时长/);
});

test('无音轨和不属于该 CID 的音轨不能当作成功', () => {
  const silent = clone(play); silent.data.dash.audio = [];
  assert.throws(() => selectBilibiliMedia(state, silent, target), /音轨/);
  const wrong = clone(play); wrong.data.dash.audio[0].baseUrl = url('audio', 999);
  assert.throws(() => selectBilibiliMedia(state, wrong, target), /音轨/);
});

test('要求 1080P 时不降级；默认画质不是清单内可用画质上限', () => {
  assert.equal(selectBilibiliMedia(state, play, target, '1080'), null);
  const hd = clone(play);
  hd.data.dash.video.push({ id: 80, codecs: 'avc1', baseUrl: url('video1080'), width: 1920, height: 1080 });
  hd.data.quality = 64;
  const result = selectBilibiliMedia(state, hd, target, '1080');
  assert.equal(result.evidence.quality, 80);
  assert.deepEqual(result.observed[0].urls, [url('video1080')]);
  assert.equal(selectBilibiliMedia(state, hd, target).evidence.quality, 80);
});

test('仅使用清单内备用地址，优先常规 CDN；单文件可用，多段明确拒绝', () => {
  const backup = clone(play);
  backup.data.dash.video[0].baseUrl = url('video').replace('upos-example.bilivideo.com', 'example.mcdn.bilivideo.cn');
  backup.data.dash.video[0].backupUrl = [url('mirror'), 'https://example.com/evil.mp4'];
  assert.deepEqual(selectBilibiliMedia(state, backup, target).observed[0].urls,
    [url('mirror'), backup.data.dash.video[0].baseUrl]);
  const combined = { code: 0, data: { quality: 32, timelength: 213824, durl: [{ url: url('combined') }] } };
  assert.equal(selectBilibiliMedia(state, combined, target).observed.length, 1);
  combined.data.durl.push({ url: url('segment2') });
  assert.throws(() => selectBilibiliMedia(state, combined, target), /播放格式暂不支持/);
});

test('不选内置 ffmpeg 解不了的 AV1；同画质优先 H.264，其次 HEVC', () => {
  const hd = clone(play);
  hd.data.dash.video.push({ id: 80, codecs: 'av01.0.08M.08', baseUrl: url('av1'), width: 1920, height: 1080 },
    { id: 80, codecs: 'hev1.1.6.L120.90', baseUrl: url('hevc'), width: 1920, height: 1080 });
  assert.deepEqual(selectBilibiliMedia(state, hd, target, '1080').observed[0].urls, [url('hevc')]);
  hd.data.dash.video.push({ id: 80, codecs: 'avc1.640032', baseUrl: url('avc'), width: 1920, height: 1080 });
  assert.deepEqual(selectBilibiliMedia(state, hd, target, '1080').observed[0].urls, [url('avc')]);
  const av1Only = clone(play);
  av1Only.data.dash.video.push({ id: 80, codecs: 'av01.0.08M.08', baseUrl: url('av1'), width: 1920, height: 1080 });
  assert.equal(selectBilibiliMedia(state, av1Only, target, '1080'), null);
  assert.equal(selectBilibiliMedia(state, av1Only, target).evidence.quality, 32);
});
