import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createServer, summarize } from '../src/mcp.mjs';

const serverPath = fileURLToPath(new URL('../src/mcp.mjs', import.meta.url));
const sample = { platform: 'bilibili', videoId: 'BV13rJX69E6W', title: '样例', output: '/tmp/样例.mp4',
  width: 1920, height: 1080, duration: 213.82, bytes: 34780462, hasAudio: true, fullDecodePassed: true };

async function connectInMemory(downloadImpl) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer({ downloadImpl }).connect(serverSide);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(clientSide);
  return client;
}

test('stdio 握手后只暴露 download_video，参数说明完整', async () => {
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverPath], stderr: 'pipe' }));
  try {
    assert.equal(client.getServerVersion().name, 'shiying');
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name), ['download_video']);
    const [tool] = tools;
    assert.match(tool.description, /登录/);
    assert.deepEqual(tool.inputSchema.required, ['input']);
    assert.deepEqual([...tool.inputSchema.properties.quality.enum].sort(), ['1080', 'auto']);
    assert.ok(tool.outputSchema.properties.output);
  } finally {
    await client.close();
  }
});

test('非法输入直接报错，不调用下载', async () => {
  let calls = 0;
  const client = await connectInMemory(async () => { calls++; return sample; });
  for (const args of [{ input: '' }, { input: 'https://www.youtube.com/watch?v=x' },
    { input: 'https://www.douyin.com.evil.example/video/123' },
    { input: 'https://www.bilibili.com/video/BV13rJX69E6W', output_dir: 'relative/dir' }]) {
    const result = await client.callTool({ name: 'download_video', arguments: args });
    assert.equal(result.isError, true, JSON.stringify(args));
  }
  const badQuality = await client.callTool({ name: 'download_video',
    arguments: { input: 'https://www.bilibili.com/video/BV13rJX69E6W', quality: '4k' } }).catch(error => ({ isError: true, error }));
  assert.equal(badQuality.isError, true);
  assert.equal(calls, 0);
  await client.close();
});

test('成功时返回摘要和结构化结果，并转发进度', async () => {
  let seen;
  const client = await connectInMemory(async (input, options) => {
    seen = { input, options };
    options.onProgress({ phase: 'resolve', message: '正在解析' });
    options.onProgress({ phase: 'download', message: '已接收 1.0 MB' });
    options.onProgress({ phase: 'complete', message: '完成' });
    return sample;
  });
  const progress = [];
  const result = await client.callTool({ name: 'download_video',
    arguments: { input: 'https://www.bilibili.com/video/BV13rJX69E6W', quality: '1080', output_dir: '/tmp/out' } },
    undefined, { onprogress: p => progress.push(p.message) });
  assert.equal(result.isError, undefined);
  assert.equal(result.structuredContent.output, sample.output);
  assert.equal(result.structuredContent.width, 1920);
  assert.equal(result.content[0].text, summarize(sample));
  assert.match(result.content[0].text, /1920×1080，3:34/);
  assert.deepEqual(progress, ['正在解析', '已接收 1.0 MB']);
  assert.equal(seen.options.quality, '1080');
  assert.equal(seen.options.outputDir, '/tmp/out');
  assert.equal(seen.options.timeoutMs, 600000);
  await client.close();
});

test('同一时间只允许一个下载，结束后可再次下载', async () => {
  let release;
  const client = await connectInMemory(() => new Promise(resolve => { release = () => resolve(sample); }));
  const args = { name: 'download_video', arguments: { input: 'https://www.bilibili.com/video/BV13rJX69E6W' } };
  const first = client.callTool(args);
  while (!release) await new Promise(r => setTimeout(r, 5));
  const second = await client.callTool(args);
  assert.equal(second.isError, true);
  assert.match(second.content[0].text, /已有下载在进行/);
  release();
  assert.equal((await first).structuredContent.title, '样例');
  release = undefined;
  const third = client.callTool(args);
  while (!release) await new Promise(r => setTimeout(r, 5));
  release();
  assert.equal((await third).isError, undefined);
  await client.close();
});

test('客户端取消会中止下载并返回错误', async () => {
  let aborted = false;
  const client = await connectInMemory((input, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { aborted = true; reject(new Error('已取消')); });
  }));
  const controller = new AbortController();
  const call = client.callTool({ name: 'download_video', arguments: { input: 'https://www.bilibili.com/video/BV13rJX69E6W' } },
    undefined, { signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(call);
  await new Promise(r => setTimeout(r, 20));
  assert.equal(aborted, true);
  await client.close();
});

test('stdout 只输出 JSON-RPC 消息', async () => {
  const child = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  const send = message => child.stdin.write(JSON.stringify(message) + '\n');
  send({ jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'download_video', arguments: { input: 'not a link' } } });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('mcp server timed out')), 5000);
    child.stdout.on('data', () => { if (stdout.includes('"id":2')) { clearTimeout(timer); resolve(); } });
  });
  child.kill();
  const lines = stdout.trim().split('\n');
  for (const line of lines) assert.equal(JSON.parse(line).jsonrpc, '2.0');
  assert.equal(JSON.parse(lines.at(-1)).result.isError, true);
});
