import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { validateRequest } from '../src/worker.mjs';

function invoke(input, cancel = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('../src/worker.mjs', import.meta.url))], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '', sent = false;
    const timer = setTimeout(() => { child.kill(); reject(new Error('worker timed out')); }, 5000);
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (!sent && stdout.includes('"ready"')) {
        sent = true;
        if (cancel) child.kill('SIGINT');
        else child.stdin.end(input);
      }
    });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', code => { clearTimeout(timer); resolve({ code, stderr, events: stdout.trim().split('\n').filter(Boolean).map(JSON.parse) }); });
  });
}
test('桌面请求只接受明确画质、绝对目录与有界文本', () => {
  const request = { input: 'https://www.bilibili.com/video/BV13rJX69E6W', quality: '1080', outputDir: '/tmp/with spaces' };
  assert.deepEqual(validateRequest(request), request);
  for (const bad of [{ ...request, input: '' }, { ...request, input: 'a'.repeat(16385) },
    { ...request, quality: '4k' }, { ...request, outputDir: '../escape' }, { ...request, outputDir: '/tmp/\0x' }]) {
    assert.throws(() => validateRequest(bad));
  }
});
test('worker 非法 JSON 和空输入输出可读错误、失败退出码，不启动浏览器', async () => {
  for (const input of ['not JSON\n', '']) {
    const result = await invoke(input);
    assert.equal(result.code, 1);
    assert.equal(result.events.at(-1).type, 'error');
    assert.equal(result.stderr, '');
  }
});
test('worker 拒绝不支持的网址，不把输入当作 shell 执行', async () => {
  const result = await invoke(JSON.stringify({ input: 'https://example.com/$(touch nope)', quality: 'auto', outputDir: '/tmp' }) + '\n');
  assert.equal(result.code, 1);
  assert.equal(result.events.at(-1).type, 'error');
  assert.ok(result.events.at(-1).message.includes('链接'));
});
test('worker 在请求前取消也会终止并返回取消事件', async () => {
  const result = await invoke('', true);
  assert.equal(result.code, 130);
  assert.equal(result.events.at(-1).type, 'cancelled');
});
