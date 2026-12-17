// MCP server for AI agents (stdio). stdout carries protocol messages only.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { download, defaultOutputDir } from './core.mjs';
import { parseInput } from './links.mjs';
import { validateRequest } from './worker.mjs';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const DESCRIPTION = [
  '下载抖音或 B站视频，保存为画面和声音齐全的 MP4，并做整段解码校验。',
  'input 可以是抖音分享文字（整段粘贴即可）、抖音视频链接或 B站 BV 视频链接；不支持 b23.tv 短链，要先换成带 BV 号的网址。',
  '下载时会在本机弹出一个独立的 Chrome 窗口。不用先登录；网站要求登录，或 B站选了 1080P 还没登录时，请提醒用户在窗口里登录，登录后下载会自动继续。',
  '一个视频通常需要几十秒到几分钟；同一时间只能进行一个下载。',
].join('');

function formatDuration(seconds) {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function summarize(result) {
  return `已保存：${result.title}，${result.width}×${result.height}，${formatDuration(result.duration)}，`
    + `${(result.bytes / 1e6).toFixed(1)} MB，${result.hasAudio ? '有声音' : '无声音'}，整段校验通过。\n文件：${result.output}`;
}

export function createServer({ downloadImpl = download } = {}) {
  const server = new McpServer({ name: 'shiying', version });
  let busy = false;

  server.registerTool('download_video', {
    title: '下载抖音 / B站视频',
    description: DESCRIPTION,
    inputSchema: {
      input: z.string().describe('抖音分享文字、抖音视频链接或 B站 BV 视频链接'),
      quality: z.enum(['auto', '1080']).default('auto')
        .describe('auto：网页当前提供的清晰度；1080：B站普通 1080P，需要登录，拿不到时失败而不会降级'),
      output_dir: z.string().optional().describe('保存目录的绝对路径；不填则保存到「下载/拾影」文件夹（~/Downloads/拾影）'),
    },
    outputSchema: {
      output: z.string(), title: z.string(), platform: z.string(), videoId: z.string(),
      width: z.number(), height: z.number(), duration: z.number(), bytes: z.number(),
      hasAudio: z.boolean(), fullDecodePassed: z.boolean(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, async ({ input, quality = 'auto', output_dir }, extra) => {
    const fail = message => ({ isError: true, content: [{ type: 'text', text: message }] });
    let request;
    if (output_dir !== undefined && !path.isAbsolute(output_dir)) return fail('output_dir 必须是绝对路径。');
    try {
      request = validateRequest({ input, quality, outputDir: output_dir ?? defaultOutputDir });
      parseInput(request.input); // reject unsupported links before any browser starts
    } catch (error) {
      return fail(error.message);
    }
    if (busy) return fail('已有下载在进行，请等它完成后再试。');
    busy = true;
    const progressToken = extra._meta?.progressToken;
    let step = 0;
    const report = event => {
      if (progressToken === undefined || event.phase === 'complete') return;
      extra.sendNotification({ method: 'notifications/progress',
        params: { progressToken, progress: ++step, message: event.message } }).catch(() => {});
    };
    try {
      const result = await downloadImpl(request.input, {
        quality: request.quality, outputDir: request.outputDir, timeoutMs: 600000,
        signal: extra.signal, onProgress: report,
      });
      const structured = {
        output: result.output, title: result.title, platform: result.platform, videoId: result.videoId,
        width: result.width, height: result.height, duration: result.duration, bytes: result.bytes,
        hasAudio: result.hasAudio, fullDecodePassed: result.fullDecodePassed,
      };
      return { content: [{ type: 'text', text: summarize(result) }], structuredContent: structured };
    } catch (error) {
      return fail(`下载失败：${extra.signal.aborted ? '已取消，已有文件未被覆盖。' : error.message}`);
    } finally {
      busy = false;
    }
  });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await createServer().connect(new StdioServerTransport());
}
