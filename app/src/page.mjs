export function proxyErrorMessage(detail, label) {
  const code = String(detail).match(/\bERR_(?:TUNNEL_CONNECTION_FAILED|PROXY_CONNECTION_FAILED)\b/)?.[0];
  return code ? `${label}的代理连接失败（${code}）。请检查代理到该站点的连接后重试。` : null;
}

export async function openVideoPage(page, url, label) {
  try {
    return await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
  } catch (error) {
    const message = proxyErrorMessage(error.message, label);
    if (message) throw new Error(message);
    // A slow page may already have committed the target URL and started the player.
    return null;
  }
}

export async function boundedPageRead(operation, timeoutMs, site = '抖音') {
  let timer;
  try {
    return await Promise.race([operation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${site}播放页面长时间没有响应，已停止等待，请重试。`)), timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}
