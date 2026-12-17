# 拾影 Shiying

粘贴链接，把抖音、B站视频存成 MP4 的 Mac 应用。也能让 Claude、Codex 等 AI 助手替你下载。

免费开源，只支持 Apple 芯片（M1 及以后）的 Mac，需要先装好 Google Chrome。

[下载 macOS 版](https://github.com/susu-xdpgq/shiying/releases/latest) · [安装说明](#下载安装)

<p align="center">
  <img src="design/ui/shiying-light-idle.png" width="49%" alt="拾影浅色界面">
  <img src="design/ui/shiying-dark-idle.png" width="49%" alt="拾影深色界面">
</p>

- 粘贴抖音分享文字或 B站视频链接，存成画面和声音齐全的 MP4。
- 不用先登录。每次下载都会打开一个独立的 Chrome 窗口，网站要求登录时在里面登一次，之后会记住。
- B站可选「自动」或「1080P」。不登录只能下到较低的清晰度；1080P 必须登录，拿不到时直接失败，不会用低清冒充。
- 抖音不能选清晰度，网站当时给什么就下什么，同一个视频有时是 1080P，有时低一些。
- 每个文件下载后都会完整解码检查，确认有画面、有声音、时长对得上才算成功。
- 不读取你日常浏览器的 Cookie，登录状态只存在拾影自己的浏览器目录里。
- 也能接到 Claude、Cursor、Codex 这类 AI 助手上，一句话让它帮你下载（见下文 MCP）。

## 能下什么

| 能下 | 暂时不能下 |
|---|---|
| 抖音单条视频，粘贴链接或整段分享文字都行 | 直播、合集批量、付费内容、加密内容 |
| B站普通视频，网址里带 BV 号；多集视频下你粘贴的那一集 | 手机 B站分享的 `b23.tv` 短链：先用浏览器打开，再复制地址栏里的网址 |
| | 画面或声音文件超过 1 GB 的视频 |

拾影不会自动过验证码，也不会绕过网站的登录或会员限制，只能下载网页本来就能播放给你看的内容。

## 下载安装

需要：**Apple 芯片（M 系列）的 Mac**、macOS 13 或更高、已安装 [Google Chrome](https://www.google.com/chrome/)。不需要装 Node 或其它工具。

1. 到 [Releases](https://github.com/susu-xdpgq/shiying/releases/latest) 下载 `Shiying-<版本>-macOS-arm64.dmg`。
2. 打开 dmg，照窗口里的箭头把「拾影」拖到右边的「应用程序」文件夹，之后从「应用程序」里打开（不要在 dmg 窗口里直接双击）。
3. 第一次打开时，macOS 会提示无法验证开发者（拾影是免费开源软件，没有付费购买苹果的开发者认证）。这时：
   - 点「完成」关掉提示；
   - 打开「系统设置 → 隐私与安全性」，往下翻到「已阻止打开"拾影"」，点「仍要打开」，再输入电脑密码确认。
   - 之后就能像普通应用一样直接打开，不会再问。

想确认下载的文件没被改过，可以核对 Releases 页面上的 `.sha256`：终端里运行 `shasum -a 256 ~/Downloads/Shiying-*.dmg`，结果应该一致。

Intel 芯片的 Mac 暂不支持，可以按下文「从源码构建」试试（未验证）。

## 使用

1. 粘贴抖音分享文字或 B站视频链接，按「下载」或 ⌘↩。
2. 每次下载都会弹出一个独立的 Chrome 窗口。网站要求登录或验证时，在里面完成；没有要求就不用管它。
3. 等待「解析 · 下载 · 校验」走完。默认保存在「下载」文件夹里的 `拾影` 文件夹（`~/Downloads/拾影`），可以在右上角改保存位置。

文件名是「标题-视频ID-任务ID.mp4」，不会覆盖已有文件，旁边有一份 JSON 记录分辨率、时长和校验结果。

拾影的数据放在这些地方，卸载时可以一起删掉：

- 登录状态：`~/Library/Application Support/Shiying/`
- 下载中间文件（失败时留着方便排查）：`~/Library/Caches/Shiying/`

## 在 AI agent 里用（MCP）

拾影带一个 MCP 服务（MCP 是 AI agent 调用外部工具的通用接口）。接上之后可以直接在 Claude、Cursor、Codex 里说「帮我把这个 B站视频下载到桌面：链接」，agent 会调用拾影下载，并告诉你文件存在哪、分辨率和时长。

它和拾影应用是同一套下载代码，登录状态和默认保存位置也共用：在应用里登录过，agent 这边就不用再登录。

**装了安装包的**，拾影里自带运行环境，按下面填就行（如果没装在「应用程序」里，换成实际路径）：

- Claude Code：

  ```bash
  claude mcp add shiying -- /Applications/拾影.app/Contents/MacOS/node /Applications/拾影.app/Contents/Resources/runtime/src/mcp.mjs
  ```

- Claude 桌面版（`~/Library/Application Support/Claude/claude_desktop_config.json`）、Cursor（`~/.cursor/mcp.json`）：

  ```json
  {
    "mcpServers": {
      "shiying": {
        "command": "/Applications/拾影.app/Contents/MacOS/node",
        "args": ["/Applications/拾影.app/Contents/Resources/runtime/src/mcp.mjs"]
      }
    }
  }
  ```

- Codex（`~/.codex/config.toml`）：

  ```toml
  [mcp_servers.shiying]
  command = "/Applications/拾影.app/Contents/MacOS/node"
  args = ["/Applications/拾影.app/Contents/Resources/runtime/src/mcp.mjs"]
  ```

**从源码构建的**，把上面的 `command` 换成 `node`（22 或更高），参数换成 `/path/to/shiying/app/src/mcp.mjs`。

服务只提供一个工具 `download_video`：

- `input`：抖音分享文字、抖音链接或 B站 BV 链接，不支持 `b23.tv` 短链。
- `quality`：`auto`（默认）或 `1080`（仅 B站）。
- `output_dir`：保存目录的绝对路径，不填就存到 `~/Downloads/拾影`。

注意：

- 每次下载都会在你电脑上弹出 Chrome 窗口。网站要求登录或验证时要你自己操作，agent 替你做不了。
- 一次只能下载一个视频，应用和 agent 也不能同时下载。
- 一个视频可能要几分钟。服务会持续发进度，但如果你的客户端还是超时，就把它的工具超时调长，比如 Claude Code 可以设置环境变量 `MCP_TOOL_TIMEOUT=600000`。

## 从源码构建

需要：Node.js 22 或更高、Google Chrome、Xcode 命令行工具（`xcode-select --install`）。

```bash
git clone https://github.com/susu-xdpgq/shiying.git
cd shiying/app && npm ci && cd ..
bash app/macos/prepare-runtime.sh
bash app/macos/build.sh --install
```

- `prepare-runtime.sh` 会从官方网站下载 Node.js 发布包和 FFmpeg 源码（核对 SHA-256），并编译一份可以合法再分发的 LGPL 版 FFmpeg，第一次要几分钟，之后会跳过。
- `build.sh --install` 生成自带运行环境的 `build/拾影.app` 并装进「应用程序」；加 `--dmg` 会再生成安装包 `build/Shiying-<版本>-macOS-arm64.dmg`。

### 命令行

不想用界面也可以直接跑：

```bash
cd app
npm start -- --url 'https://www.bilibili.com/video/BV13rJX69E6W'
```

- `--quality 1080`：B站要求 1080P，拿不到就失败。
- `--output <目录>`：保存位置。
- `--timeout <秒>`：等待页面的时间，默认 120，范围 10–600。

也可以双击根目录的 `开始下载.command`。

## 开发

```bash
cd app
npm test            # 单元测试和 worker 协议测试
npm run check       # 语法检查
npm run test:media  # 用合成素材测音画合并和解码
```

- `app/src/`：下载核心（Node + playwright-core，调用 `app/vendor/ffmpeg`）。
- `app/src/mcp.mjs`：给 AI agent 用的 MCP 服务。
- `app/macos/`：SwiftUI 界面（通过逐行 JSON 和 Node worker 通信）、构建脚本和运行环境准备脚本。
- `docs/spec.md`：产品范围和验收标准；`docs/progress.md`：开发记录。

## 声明

仅供个人学习和保存自己有权使用的内容。请遵守抖音、B站的用户协议和所在地法律，尊重创作者版权，不要用于再分发或商业用途。

安装包里自带的第三方软件：Node.js（MIT 等，见其 LICENSE）、FFmpeg（LGPL 2.1，从官方源码编译，源码地址和编译参数见应用内 `Contents/Resources/licenses/`）以及 npm 依赖（各自的许可证在 `Contents/Resources/runtime/node_modules` 中）。

## License

[MIT](LICENSE)
