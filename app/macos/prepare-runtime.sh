#!/bin/bash
# Prepare the redistributable runtime used by the app bundle:
#   app/vendor/ffmpeg      LGPL ffmpeg built from the official source (system libraries only)
#   app/vendor/node/       official Node.js darwin-arm64 binary and its LICENSE
# Downloads are verified against pinned SHA-256 values. Existing, matching outputs are reused.
set -euo pipefail

NODE_VERSION=22.23.5
NODE_SHA256=e7131995759b61a0170b646010d2ad35a5d37b4cb0d471f3e8317eac6f742f3d
FFMPEG_VERSION=9.0.3
FFMPEG_SHA256=ca9648b3add91f598ae8fecdddc18d8e58adc210efff22fd14a3ed39664aa7da

app_dir="$(cd "$(dirname "$0")/.." && pwd)"
vendor="$app_dir/vendor"
cache="$vendor/cache"
mkdir -p "$cache"

fail() { printf '准备运行环境失败：%s\n' "$1" >&2; exit 1; }
[[ "$(uname -m)" == arm64 ]] || fail '只支持 Apple 芯片（arm64）的 Mac。'

fetch() { # url file sha256
  local url=$1 file=$2 sha=$3
  if [[ -f "$cache/$file" ]] && [[ "$(shasum -a 256 "$cache/$file" | cut -d' ' -f1)" == "$sha" ]]; then return; fi
  printf '下载 %s\n' "$url"
  curl -fL --retry 3 -o "$cache/$file.part" "$url"
  [[ "$(shasum -a 256 "$cache/$file.part" | cut -d' ' -f1)" == "$sha" ]] || fail "$file 校验不一致，已停止。"
  mv "$cache/$file.part" "$cache/$file"
}

# Node.js
if [[ ! -x "$vendor/node/bin/node" ]] || [[ "$("$vendor/node/bin/node" -v)" != "v$NODE_VERSION" ]]; then
  file="node-v$NODE_VERSION-darwin-arm64.tar.gz"
  fetch "https://nodejs.org/dist/v$NODE_VERSION/$file" "$file" "$NODE_SHA256"
  tmp="$vendor/node.tmp"
  rm -rf "$tmp" && mkdir -p "$tmp/bin"
  tar -xzf "$cache/$file" -C "$tmp" --strip-components 1 "node-v$NODE_VERSION-darwin-arm64/bin/node" "node-v$NODE_VERSION-darwin-arm64/LICENSE"
  rm -rf "$vendor/node" && mv "$tmp" "$vendor/node"
fi
printf 'Node: %s\n' "$("$vendor/node/bin/node" -v)"

# ffmpeg (LGPL, no external libraries, no network protocols)
if [[ ! -x "$vendor/ffmpeg" ]] || ! "$vendor/ffmpeg" -hide_banner -version | head -1 | grep -q "ffmpeg version $FFMPEG_VERSION "; then
  file="ffmpeg-$FFMPEG_VERSION.tar.xz"
  fetch "https://ffmpeg.org/releases/$file" "$file" "$FFMPEG_SHA256"
  src="$vendor/build/ffmpeg-$FFMPEG_VERSION"
  rm -rf "$src" && mkdir -p "$vendor/build"
  tar -xf "$cache/$file" -C "$vendor/build"
  printf '编译 ffmpeg %s（首次需要几分钟）…\n' "$FFMPEG_VERSION"
  log="$vendor/build/ffmpeg-build.log"
  if ! (
    cd "$src"
    ./configure --cc=clang --arch=arm64 \
      --extra-cflags=-mmacosx-version-min=13.0 --extra-ldflags=-mmacosx-version-min=13.0 \
      --disable-autodetect --enable-zlib --disable-network \
      --disable-doc --disable-ffplay --disable-ffprobe --disable-debug \
      --enable-static --disable-shared
    make -j"$(sysctl -n hw.ncpu)" ffmpeg
  ) >"$log" 2>&1; then
    tail -20 "$log" >&2
    fail "ffmpeg 编译失败，完整日志：$log"
  fi
  cp "$src/ffmpeg" "$vendor/ffmpeg.tmp" && mv "$vendor/ffmpeg.tmp" "$vendor/ffmpeg"
  cp "$src/COPYING.LGPLv2.1" "$vendor/ffmpeg-LICENSE.txt"
  printf 'FFmpeg %s, built from https://ffmpeg.org/releases/%s (SHA-256 %s)\nConfiguration: %s\n' \
    "$FFMPEG_VERSION" "$file" "$FFMPEG_SHA256" "$("$vendor/ffmpeg" -hide_banner -buildconf | tr -s ' \n' ' ')" > "$vendor/ffmpeg-SOURCE.txt"
fi

# Redistribution checks
license="$("$vendor/ffmpeg" -hide_banner -L)"
grep -q 'GNU Lesser General Public' <<<"$license" || fail 'ffmpeg 不是 LGPL 版本。'
if "$vendor/ffmpeg" -hide_banner -buildconf | grep -qE -- '--enable-(nonfree|gpl)'; then fail 'ffmpeg 含 nonfree 或 GPL 组件。'; fi
if otool -L "$vendor/ffmpeg" | tail -n +2 | grep -vE '^\s+(/usr/lib/|/System/Library/)'; then fail 'ffmpeg 依赖了系统以外的库。'; fi
printf 'FFmpeg: %s（LGPL，仅系统库）\n' "$("$vendor/ffmpeg" -hide_banner -version | head -1 | cut -d' ' -f3)"
