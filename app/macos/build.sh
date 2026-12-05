#!/bin/bash
# Build the self-contained 拾影.app (see docs/conventions.md for the bundle layout).
#   --install  copy it to /Applications
#   --dmg      also make build/Shiying-<version>-macOS-arm64.dmg and its .sha256
set -euo pipefail
install=false
dmg=false
for arg in "$@"; do
  case "$arg" in
    --install) install=true ;;
    --dmg) dmg=true ;;
    *) printf 'Unknown option: %s\nUsage: bash app/macos/build.sh [--install] [--dmg]\n' "$arg" >&2; exit 2 ;;
  esac
done
project_dir="$(cd "$(dirname "$0")/../.." && pwd)"
app_dir="$project_dir/app"
vendor="$app_dir/vendor"
fail() { printf '构建失败：%s\n' "$1" >&2; exit 1; }
[[ -x "$vendor/ffmpeg" && -x "$vendor/node/bin/node" ]] || fail '缺少运行环境，请先运行 bash app/macos/prepare-runtime.sh'
[[ -d "$app_dir/node_modules/playwright-core" ]] || fail '缺少依赖，请先在 app 目录运行 npm ci'
# Ship exactly the locked production dependencies (no leftovers such as an old ffmpeg-static).
(cd "$app_dir" && npm ls --omit=dev --all >/dev/null 2>&1) || fail 'node_modules 与锁文件不一致（有多余或缺失的依赖），请先在 app 目录运行 npm ci'
version="$(plutil -extract CFBundleShortVersionString raw "$app_dir/macos/Info.plist")"
package_version="$("$vendor/node/bin/node" -p 'require(process.argv[1]).version' "$app_dir/package.json")"
[[ "$version" == "$package_version" ]] || fail "Info.plist 版本 $version 与 package.json 版本 $package_version 不一致"

app_bundle="$project_dir/build/拾影.app"
contents="$app_bundle/Contents"
runtime="$contents/Resources/runtime"
licenses="$contents/Resources/licenses"
rm -rf "$app_bundle"
mkdir -p "$contents/MacOS" "$runtime/vendor" "$licenses" "$project_dir/build/module-cache"
cp "$app_dir/macos/Info.plist" "$contents/Info.plist"

xcrun swiftc -swift-version 5 -parse-as-library -O -target arm64-apple-macosx13.0 \
  -module-cache-path "$project_dir/build/module-cache" \
  "$app_dir/macos/Shiying.swift" -o "$contents/MacOS/Shiying"
xcrun swift -module-cache-path "$project_dir/build/module-cache" "$app_dir/macos/MakeIcon.swift" "$project_dir/build/Shiying.iconset"
iconutil -c icns "$project_dir/build/Shiying.iconset" -o "$contents/Resources/ShiyingIcon.icns"

# Runtime: executables live in MacOS/ so the bundle can be signed; JS and dependencies in Resources/runtime.
cp "$vendor/node/bin/node" "$contents/MacOS/node"
cp "$vendor/ffmpeg" "$contents/MacOS/ffmpeg"
ditto "$app_dir/src" "$runtime/src"
cp "$app_dir/package.json" "$app_dir/package-lock.json" "$runtime/"
ditto "$app_dir/node_modules" "$runtime/node_modules"
ln -s ../../../MacOS/ffmpeg "$runtime/vendor/ffmpeg"

cp "$project_dir/LICENSE" "$licenses/Shiying-LICENSE.txt"
cp "$vendor/node/LICENSE" "$licenses/Node.js-LICENSE.txt"
cp "$vendor/ffmpeg-LICENSE.txt" "$licenses/FFmpeg-LGPL-2.1.txt"
cp "$vendor/ffmpeg-SOURCE.txt" "$licenses/FFmpeg-SOURCE.txt"
cp "$app_dir/macos/prepare-runtime.sh" "$licenses/FFmpeg-build-script.sh"
cat > "$licenses/README.txt" <<'TXT'
拾影 is MIT licensed (Shiying-LICENSE.txt).
Bundled third-party software:
- Node.js (Contents/MacOS/node): Node.js-LICENSE.txt
- FFmpeg (Contents/MacOS/ffmpeg): LGPL v2.1, FFmpeg-LGPL-2.1.txt. Built unmodified from the official source; the exact source
  archive is attached to the same GitHub Release (ffmpeg-<version>.tar.xz). Build configuration: FFmpeg-SOURCE.txt;
  build script: FFmpeg-build-script.sh.
  This software is based in part on the work of the Independent JPEG Group.
- npm packages (Contents/Resources/runtime/node_modules): each package's own LICENSE file in its folder
TXT

# Ad-hoc signature (no Apple developer identity): inner executables first, then the bundle.
codesign --force --sign - "$contents/MacOS/node"
codesign --force --sign - "$contents/MacOS/ffmpeg"
codesign --force --sign - "$app_bundle"
codesign --verify --deep --strict "$app_bundle"
printf 'Built: %s (%s)\n' "$app_bundle" "$version"

if $install; then
  target="/Applications/拾影.app"
  rm -rf "$target"
  ditto "$app_bundle" "$target"
  printf 'Installed: %s\n' "$target"
fi

if $dmg; then
  stage="$project_dir/build/dmg-stage"
  image="$project_dir/build/Shiying-$version-macOS-arm64.dmg"
  writable="$project_dir/build/dmg-writable.dmg"
  volume="/Volumes/拾影"
  # Window layout (Finder points; icon positions are centers). MakeDMGBackground.swift draws to match.
  win_w=600 win_h=400 app_x=150 apps_x=450 icon_y=170 icon_size=128
  [[ ! -e "$volume" ]] || fail "$volume 已挂载，请先推出它"
  rm -rf "$stage" "$image" "$writable"
  mkdir -p "$stage/.background"
  ditto "$app_bundle" "$stage/拾影.app"
  ln -s /Applications "$stage/应用程序"
  xcrun swift -module-cache-path "$project_dir/build/module-cache" "$app_dir/macos/MakeDMGBackground.swift" \
    "$project_dir/build/dmg-background" "$win_w" "$win_h" "$app_x" "$apps_x" "$icon_y" "$icon_size"
  tiffutil -cathidpicheck "$project_dir/build/dmg-background/background.png" \
    "$project_dir/build/dmg-background/background@2x.png" -out "$stage/.background/background.tiff"
  # Lay out a writable image with Finder (first run asks to allow controlling Finder), then compress it.
  hdiutil create -quiet -volname 拾影 -srcfolder "$stage" -fs HFS+ -format UDRW -size 400m "$writable"
  hdiutil attach -quiet -readwrite -noverify -noautoopen "$writable"
  osascript - "$win_w" "$win_h" "$app_x" "$apps_x" "$icon_y" "$icon_size" <<'APPLESCRIPT' || { hdiutil detach -quiet "$volume"; fail '访达排版失败：请在「系统设置 → 隐私与安全性 → 自动化」里允许控制「访达」后重试'; }
on run argv
  set {winW, winH, appX, appsX, iconY, iconSize} to {item 1 of argv as integer, item 2 of argv as integer, item 3 of argv as integer, item 4 of argv as integer, item 5 of argv as integer, item 6 of argv as integer}
  tell application "Finder"
    tell disk "拾影"
      open
      set current view of container window to icon view
      set toolbar visible of container window to false
      set statusbar visible of container window to false
      set bounds of container window to {200, 120, 200 + winW, 120 + winH}
      set viewOptions to icon view options of container window
      set arrangement of viewOptions to not arranged
      set icon size of viewOptions to iconSize
      set text size of viewOptions to 13
      set background picture of viewOptions to file ".background:background.tiff"
      set position of item "拾影.app" of container window to {appX, iconY}
      set position of item "应用程序" of container window to {appsX, iconY}
      update without registering applications
      delay 1
      close
    end tell
  end tell
end run
APPLESCRIPT
  sync
  [[ -f "$volume/.DS_Store" ]] || { hdiutil detach -quiet "$volume"; fail '访达没有写入窗口布局（.DS_Store）'; }
  hdiutil detach -quiet "$volume"
  hdiutil convert -quiet "$writable" -format UDZO -o "$image"
  rm -rf "$stage" "$writable"
  (cd "$project_dir/build" && shasum -a 256 "$(basename "$image")" > "$(basename "$image").sha256")
  # LGPL: the FFmpeg source goes into the same Release as the binary.
  ffmpeg_source="$(ls "$vendor"/cache/ffmpeg-*.tar.xz | head -1)"
  cp "$ffmpeg_source" "$project_dir/build/"
  printf 'FFmpeg source for the release: %s\n' "$project_dir/build/$(basename "$ffmpeg_source")"
  printf 'DMG: %s (%s)\n' "$image" "$(du -h "$image" | cut -f1)"
fi
