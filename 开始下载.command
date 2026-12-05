#!/bin/zsh
set -eu
cd "${0:A:h}/app"
if ! command -v node >/dev/null 2>&1; then
  print '未找到 Node.js 22 或更高版本。请先安装运行环境。'
  read -k 1 '?按任意键关闭…'
  exit 1
fi
if [[ ! -d node_modules ]]; then
  print '项目依赖尚未安装，请先在 app 目录运行 npm ci。'
  read -k 1 '?按任意键关闭…'
  exit 1
fi
if [[ ! -x vendor/ffmpeg ]]; then
  print '缺少 ffmpeg，请先在项目根目录运行 bash app/macos/prepare-runtime.sh。'
  read -k 1 '?按任意键关闭…'
  exit 1
fi
download_status=0
node src/cli.mjs || download_status=$?
read -k 1 '?按任意键关闭…'
exit "$download_status"
