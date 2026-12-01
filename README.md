# 拾影 Shiying

下载抖音和 B站视频的 macOS 小工具。需要先登录账号。

<p align="center">
  <img src="design/ui/shiying-light-idle.png" width="49%" alt="拾影浅色界面">
  <img src="design/ui/shiying-dark-idle.png" width="49%" alt="拾影深色界面">
</p>

- 粘贴抖音分享文字或 B站视频链接，存成画面和声音齐全的 MP4。
- 首次下载会打开一个独立的 Chrome 窗口，在里面登录抖音或 B站账号，之后会记住。
- B站可选「自动」或「1080P」。1080P 需要登录，拿不到时直接失败，不会用低清冒充。
- 每个文件下载后都会完整解码检查，确认有画面、有声音、时长对得上才算成功。
- 不读取你日常浏览器的 Cookie，登录状态只存在项目自己的浏览器目录里。

## 环境要求

- macOS 13 或更高
- Google Chrome
- Node.js 22 或更高
- Xcode 命令行工具（`xcode-select --install`），用来编译界面

## 安装和构建

```bash
git clone https://github.com/susu-xdpgq/shiying.git
cd shiying/app && npm ci && cd ..
bash app/macos/build.sh --install
```

构建完会自动装到「应用程序」文件夹，在启动台或 Spotlight 里搜「拾影」就能打开。不加 `--install` 则只生成 `build/拾影.app`，不碰「应用程序」。

这是本机构建版本：应用会从项目目录读取下载代码、使用本机的 Node，所以**项目目录要保留**，挪走或删掉后应用就打不开下载功能；也不能单独把 `.app` 拷到别的电脑用。改了界面代码后，重新运行上面的构建命令即可更新。

## 使用

1. 粘贴抖音分享文字或 B站视频链接，按「下载」或 ⌘↩。
2. 第一次会弹出独立的 Chrome 窗口，在里面正常登录，遇到网站验证也在这里完成。
3. 等待「解析 · 下载 · 校验」走完。默认保存在项目的 `downloads/`，可以在右上角改保存位置。

文件名是「标题-视频ID-任务ID.mp4」，不会覆盖已有文件，旁边有一份 JSON 记录分辨率、时长和校验结果。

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

## 在 AI agent 里用（MCP）

拾影带一个 MCP 服务，接上之后可以直接在 Claude、Cursor、Codex 里说「帮我把这个 B站视频下载到桌面：链接」，agent 会调用拾影下载，并告诉你文件存在哪、分辨率和时长。

它和上面的应用、命令行是同一套下载代码，登录状态和默认保存位置也共用，不想用 MCP 就不用管这一节。

先按「安装和构建」装好依赖（`npm ci`），下面的 `/path/to/shiying` 换成你克隆下来的项目路径。

**Claude Code**

```bash
claude mcp add shiying -- node /path/to/shiying/app/src/mcp.mjs
```

**Claude 桌面版**（`~/Library/Application Support/Claude/claude_desktop_config.json`）、**Cursor**（`~/.cursor/mcp.json`）

```json
{
  "mcpServers": {
    "shiying": {
      "command": "node",
      "args": ["/path/to/shiying/app/src/mcp.mjs"]
    }
  }
}
```

**Codex**（`~/.codex/config.toml`）

```toml
[mcp_servers.shiying]
command = "node"
args = ["/path/to/shiying/app/src/mcp.mjs"]
```

服务只提供一个工具 `download_video`：

- `input`：抖音分享文字、抖音链接或 B站 BV 链接。
- `quality`：`auto`（默认）或 `1080`（仅 B站）。
- `output_dir`：保存目录的绝对路径，不填就存到项目的 `downloads/`。

注意：

- 第一次用或登录过期时，会在你电脑上弹出 Chrome 窗口，要你自己登录，agent 替你登录不了。
- 一次只能下载一个视频，应用和 agent 也不能同时下载。
- 一个视频可能要几分钟。服务会持续发进度，但如果你的客户端还是超时，就把它的工具超时调长，比如 Claude Code 可以设置环境变量 `MCP_TOOL_TIMEOUT=600000`。
- `node` 要是 22 或更高版本；如果客户端找不到 `node`，把 `command` 换成它的完整路径（终端里运行 `which node` 查看）。

## 支持范围

支持：

- 抖音单条视频，链接或整段分享文字都行。
- B站普通 BV 视频，`p=2` 这样的分 P 参数会保留；`t=` 播放位置会忽略，下载整集。

不支持：b23 短链、直播、合集批量、付费内容、DRM 加密内容。

程序不会自动过验证码，也不会绕过网站的登录或会员限制。能下载的只是你登录后网页本来就能播放的内容。

## 开发

```bash
cd app
npm test            # 单元测试和 worker 协议测试
npm run check       # 语法检查
npm run test:media  # 用合成素材测音画合并和解码
```

- `app/src/`：下载核心（Node + playwright-core + ffmpeg-static）。
- `app/src/mcp.mjs`：给 AI agent 用的 MCP 服务。
- `app/macos/`：SwiftUI 界面，通过逐行 JSON 和 Node worker 通信。
- `docs/spec.md`：产品范围和验收标准；`docs/progress.md`：开发记录。

## 声明

仅供个人学习和保存自己有权使用的内容。请遵守抖音、B站的用户协议和所在地法律，尊重创作者版权，不要用于再分发或商业用途。

## License

[MIT](LICENSE)
