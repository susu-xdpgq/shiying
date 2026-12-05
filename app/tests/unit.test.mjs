import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInput, videoId, isMediaUrl, mediaGroup, safeFilename, chooseTracks, completeMediaGroup, playbackTracks } from '../src/links.mjs';
import { parseProbe } from '../src/media.mjs';
import { boundedPageRead, isStalledDouyinPlayer } from '../src/core.mjs';
import { openVideoPage, proxyErrorMessage } from '../src/page.mjs';

test('报告实际代理错误，过滤访问地址，普通导航超时仍允许读取播放器', async () => {
  const url = 'https://www.douyin.com/video/123?private=example';
  const slow = { goto: async () => { throw new Error('Timeout 30000ms exceeded'); } };
  const broken = { goto: async () => { throw new Error(`page.goto: net::ERR_TUNNEL_CONNECTION_FAILED at ${url}`); } };
  assert.equal(await openVideoPage(slow, url, '抖音分享页'), null);
  await assert.rejects(openVideoPage(broken, url, '抖音分享页'), error =>
    error.message.includes('抖音分享页的代理连接失败') && !error.message.includes('private'));
  assert.match(proxyErrorMessage('net::ERR_PROXY_CONNECTION_FAILED', '抖音播放器脚本'), /播放器脚本的代理连接失败/);
  assert.equal(proxyErrorMessage('net::ERR_ABORTED', '视频页'), null);
});

test('仅恢复目标抖音视频的空加载页，跳转、资源、登录和验证都不触发刷新', () => {
  const empty = { loading: true, videoCount: 0, title: '' };
  assert.equal(isStalledDouyinPlayer(empty, '123', '123', false), true);
  for (const change of [{ loading: false }, { videoCount: 1 }, { title: '目标' },
    { unavailable: true }, { verification: true }, { loginPrompt: true }]) {
    assert.equal(isStalledDouyinPlayer({ ...empty, ...change }, '123', '123', false), false);
  }
  assert.equal(isStalledDouyinPlayer(empty, '456', '123', false), false);
  assert.equal(isStalledDouyinPlayer(empty, '123', '123', true), false);
});

test('网页脚本不响应时在有限时间内退出，正常读取保留结果', async () => {
  assert.equal(await boundedPageRead(Promise.resolve('ready'), 100), 'ready');
  await assert.rejects(boundedPageRead(new Promise(() => {}), 20), /页面长时间没有响应/);
});

test('从中文分享文字和 Markdown 中提取真实短链，去掉跟踪参数', () => {
  assert.deepEqual(parseInput('6.66 分享内容 [视频](https://v.douyin.com/8aRn0Uqr99I/) 复制打开'), {
    url: 'https://v.douyin.com/8aRn0Uqr99I/', id: null,
  });
  assert.equal(parseInput('https://www.iesdouyin.com/share/video/7696453787090750755/?tracking=x').url,
    'https://www.douyin.com/video/7696453787090750755');
});

test('不接受混淆域名、本地文件、用户凭证或非视频页面', () => {
  for (const input of ['https://www.douyin.com.evil.example/video/123', 'file:///etc/passwd',
    'https://douyin.com@evil.example/video/123', 'https://u:p@www.douyin.com/video/123',
    'http://www.douyin.com/video/123', 'https://www.douyin.com/user/123', 'https://www.bilibili.com/video/BVabc']) {
    assert.throws(() => parseInput(input));
  }
  assert.equal(videoId('https://example.com/video/123'), null);
});

test('媒体仅接受已知CDN视频路径，音画通过同一素材分组', () => {
  const video = 'https://v26-web.douyinvod.com/sign1/deadline/video/tos/cn/asset/media-video-hvc1/?secret=ignored';
  const audio = 'https://v26-web.douyinvod.com/sign2/deadline/video/tos/cn/asset/media-audio-und-mp4a/';
  assert.equal(isMediaUrl(video), true);
  assert.equal(isMediaUrl('https://douyinvod.com.evil.test/video/a'), false);
  assert.equal(isMediaUrl('https://v26-web.douyinvod.com/monitor/a'), false);
  assert.equal(mediaGroup(video), mediaGroup(audio));
  assert.equal(mediaGroup(video), mediaGroup('https://v26-web.douyinvod.com/sign/deadline/video/tos/cn/asset/'));
});

test('拒绝无声音、错误时长、其他素材音轨；接受完整音视频组合', () => {
  const v = { path: 'v', video: true, audio: false, width: 576, height: 1024, duration: 155.33, group: 'asset' };
  const a = { path: 'a', video: false, audio: true, duration: 155.5, group: 'asset' };
  assert.throws(() => chooseTracks([v], 155.33), /完整音视频/);
  assert.throws(() => chooseTracks([v, { ...a, group: 'other' }], 155.33));
  assert.throws(() => chooseTracks([v, a], 50));
  assert.deepEqual(chooseTracks([v, a], 155.33), { video: v, audio: a });
  const combined = { ...v, audio: true };
  assert.deepEqual(chooseTracks([combined], 155.33), { video: combined, audio: combined });
});

test('分离流先到音轨时继续收集，不能拼接不同素材，完整组优先于不完整组', () => {
  const audio = {url: 'https://v26-web.douyinvod.com/sign/video/asset/media-audio-und-mp4a/', group: 'asset'};
  const video = {url: 'https://v26-web.douyinvod.com/sign/video/asset/media-video-hvc1/', group: 'asset'};
  const other = {...audio, group: 'other'};
  assert.equal(completeMediaGroup([audio]), null);
  assert.equal(completeMediaGroup([other, video]), null);
  assert.deepEqual(completeMediaGroup([other, audio, video]), [audio, video]);
  const combined = {url: 'https://v26-web.douyinvod.com/sign/video/combined/', group: 'combined'};
  assert.deepEqual(completeMediaGroup([combined]), [combined]);
});

test('从目标视频详情选择主播放地址和独立音轨，保留备用节点并排除下载水印和封面地址', () => {
  const v = 'https://v26-web.douyinvod.com/sign/video/main/';
  const backup = 'https://v3-web.douyinvod.com/sign/video/main/';
  const a = 'https://v26-web.douyinvod.com/sign/video/audio/media-audio-und-mp4a/';
  const data = {aweme_detail: {aweme_id: '123', video: {play_addr: {url_list: [v, backup, 'https://evil.example/video/main/']},
    bit_rate_audio: [{audio_meta: {url_list: [a]}}], download_addr: {url_list: ['https://v26-web.douyinvod.com/sign/video/watermark/']}}}};
  assert.equal(playbackTracks(data, '456'), null);
  assert.deepEqual(playbackTracks(data, '123'), [{url: v, urls: [v, backup], group: 'douyin:123'}, {url: a, urls: [a], group: 'douyin:123'}]);
  assert.equal(playbackTracks({aweme_detail: {aweme_id: '123', video: {}}}, '123'), null);
});

test('文件名不含目录穿越或控制字符，解析器不会把损坏文件当成功', () => {
  assert.ok(!/[\\/\x00-\x1f]/.test(safeFilename('../../这是标题\n.mp4')));
  assert.equal(parseProbe('Invalid data found when processing input').video, false);
  assert.ok(Number.isNaN(parseProbe('Invalid data').duration));
  assert.deepEqual(parseProbe('Duration: 00:02:35.50\nStream #0:0: Video: h264, yuv420p, 576x1024\nStream #0:1: Audio: aac'), {
    duration: 155.5, video: true, audio: true, width: 576, height: 1024,
  });
});

test('登录状态、中间文件和默认下载位置都在用户目录，不在项目里', async () => {
  const os = await import('node:os');
  const { dataDir, cacheDir, defaultOutputDir } = await import('../src/core.mjs');
  const home = os.homedir();
  assert.equal(dataDir, `${home}/Library/Application Support/Shiying`);
  assert.equal(cacheDir, `${home}/Library/Caches/Shiying`);
  assert.equal(defaultOutputDir, `${home}/Downloads/拾影`);
  const projectDir = new URL('../..', import.meta.url).pathname;
  for (const dir of [dataDir, cacheDir, defaultOutputDir]) assert.ok(!dir.startsWith(projectDir), dir);
});

test('Mac 界面的默认保存目录与下载核心一致', async () => {
  const { readFile } = await import('node:fs/promises');
  const swift = await readFile(new URL('../macos/Shiying.swift', import.meta.url), 'utf8');
  assert.match(swift, /defaultOutputDirectory = NSHomeDirectory\(\) \+ "\/Downloads\/拾影"/,
    '改了 core.mjs 的 defaultOutputDir 时，要同步改 Shiying.swift 的 Runtime.defaultOutputDirectory');
});
