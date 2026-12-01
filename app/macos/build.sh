#!/bin/bash
set -euo pipefail
install=false
for arg in "$@"; do
  case "$arg" in
    --install) install=true ;;
    *) printf 'Unknown option: %s\nUsage: bash app/macos/build.sh [--install]\n' "$arg" >&2; exit 2 ;;
  esac
done
project_dir="$(cd "$(dirname "$0")/../.." && pwd)"
app_bundle="$project_dir/build/拾影.app"
node_binary="$(command -v node)"
mkdir -p "$app_bundle/Contents/MacOS" "$app_bundle/Contents/Resources" "$project_dir/build/module-cache"
cp "$project_dir/app/macos/Info.plist" "$app_bundle/Contents/Info.plist"
python3 - "$app_bundle/Contents/Resources/configuration.json" "$project_dir" "$node_binary" <<'PY'
import json,sys
from pathlib import Path
Path(sys.argv[1]).write_text(json.dumps({'projectRoot':sys.argv[2],'nodePath':sys.argv[3]},ensure_ascii=False))
PY
xcrun swiftc -swift-version 5 -parse-as-library -O -target "$(uname -m)-apple-macosx13.0" \
  -module-cache-path "$project_dir/build/module-cache" \
  "$project_dir/app/macos/Shiying.swift" -o "$app_bundle/Contents/MacOS/Shiying"
xcrun swift -module-cache-path "$project_dir/build/module-cache" "$project_dir/app/macos/MakeIcon.swift" "$project_dir/build/Shiying.iconset"
iconutil -c icns "$project_dir/build/Shiying.iconset" -o "$app_bundle/Contents/Resources/ShiyingIcon.icns"
printf 'Built: %s\n' "$app_bundle"

if $install; then
  target="/Applications/拾影.app"
  rm -rf "$target"
  ditto "$app_bundle" "$target"
  printf 'Installed: %s（项目目录需保留，应用会从这里读取下载代码）\n' "$target"
fi
