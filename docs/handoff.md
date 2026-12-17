# 交接文档

更新：2026-12-17。

12-17 最新：阶段八，登录说法改成「不用先登录，网站要求时再登」，报错写清原因和下一步，下载逻辑不变。0.5.3 安装包和更新说明已备好（build/），等用户同意后推送并发布。已知：抖音取网页默认清晰度，同一条视频有时 1080P、有时 576P。详见 spec.md 阶段八、progress.md。

12-15：阶段七，下载成功后自动删除本次任务的中间文件目录（失败、取消的保留），媒体下载从整体 90 秒上限改为连续 30 秒没收到数据才超时；npm test 共 38 项，B站 1080P 真实下载通过且本次中间文件已删除；抖音样例真实下载通过。0.5.2 已发布到 GitHub Releases；本机「应用程序」里是代码相同、版本号仍为 0.5.1 的一份。详见 spec.md 阶段七、progress.md。

12-06 最新：0.5.0 免费安装包。应用自带 Node 和 LGPL ffmpeg（app/macos/prepare-runtime.sh 准备，产物在 app/vendor/），build.sh --dmg 出 build/Shiying-0.5.0-macOS-arm64.dmg。数据改存 ~/Library/Application Support/Shiying、~/Library/Caches/Shiying，默认下载到 ~/Downloads/拾影。项目里的 scratch/browser-profile、downloads/ 已不再写入。详见 spec.md 阶段六、progress.md。

12-01 晚：新增 MCP 服务 app/src/mcp.mjs（0.4.0），AI agent 可调用 download_video 下载；npm test 共 28 项。详见 spec.md 阶段五、progress.md。

12-01 最新：产品改名「拾影」(shiying)，界面改为墨绿单栏，准备以 MIT 许可公开到 GitHub。详见 spec.md 阶段四和 progress.md 2026-12-01。

11-29：本机网络代理导致的抖音/B站识别失败已恢复，同一批链接经 CLI 和原生窗口均下载成功（含页面检查 8 秒上限之后的真实 CLI 下载），B站登录后 1080P 再次通过。22 项单元/IPC 测试、语法检查和 1 项媒体验证通过。详见 progress.md 2026-11-29。

以下为 11-05 记录：

最新修复：抖音播放清单以 aweme_id 核对，优先下载详情内的主播放地址和音轨，不再把自适应音画的不同路径误判为不同视频。媒体监听已提前到短链导航之前；兜底等待同组音画到齐。抖音 Chrome 不传 --enable-automation，B站保持既有启动参数。解析诊断保存在单次 scratch/runs 目录内，不包含 Cookie 或签名地址。

原生界面短链 059IeOHkO7g 实测完成，任务 4fc5a461：720×1280、315.14 秒、含音轨、完整解码通过。18 项单元/IPC 测试、语法检查和本地媒体验证通过。核心源码由现有 .app 每次启动 worker 时读取，无需重新安装。附加 CLI 回归发生网页脚本挂起并已取消；新增每次页面检查 8 秒上限及其自动测试，尚未完成这项保护后的另一轮真实 CLI 下载，不将该次取消记录为成功。

## 当前状态

阶段一、二下载核心已交付：抖音和 B站 CLI。各平台一个真实样例通过，其中 B站已验证 480P 和登录后的 1920×1080。22 项单元/IPC 测试及 1 项媒体验证通过（2026-11-29）；旧测试成片已按用户要求删除，downloads 中的测试成片已全部清理；详情见 progress.md。Mac 原生图形界面已完成，并通过 B站 1080P 真实下载、取消重试、Finder 定位和默认播放器打开验收。

## 运行与验证

本机 Node.js 22+ 和 Chrome。依赖已安装在 app/node_modules；迁移机器后在 app 中运行 npm ci。
优先在 Finder 双击 build/拾影.app；命令行入口仍可双击根目录「开始下载.command」，粘贴抖音分享文字或 B站 BV 链接回车；也可在 app 中运行 npm start -- --url '抖音链接'。
验证：在 app 中运行 npm test、npm run check、npm run test:media；启动脚本用 zsh -n 检查。

## 核心文件

- app/src/bilibili.mjs：B站 BV/CID/分 P 核对、清单及备用媒体 URL、1080P 等待。
- app/src/links.mjs：输入域名检查、短链识别、媒体组及音视频匹配。
- app/src/core.mjs：专用 Chrome、运行时媒体请求、下载和输出流程。
- app/src/media.mjs：项目自带 FFmpeg 检查、无转码合并、整段解码。
- app/src/cli.mjs：命令行及取消。
- app/src/worker.mjs：原生 UI 的 JSON IPC 入口。
- app/src/mcp.mjs：给 AI agent 用的 MCP 服务（stdio），工具 download_video。
- app/macos/Shiying.swift：原生窗口、任务状态和子进程生命周期。
- app/macos/prepare-runtime.sh：下载校验 Node、编译 LGPL ffmpeg 到 app/vendor/（不提交）。
- app/macos/build.sh：构建自带运行环境的 .app，--install 装进「应用程序」，--dmg 出安装包；build/ 不提交。
- ~/Downloads/拾影/：默认下载位置；~/Library/Application Support/Shiying/：登录状态；~/Library/Caches/Shiying/runs/：中间产物，成功的任务自动删除本次目录，失败和取消的保留。
- scratch/：测试素材和验收文件；不提交、不自动删除。

## 后续工作与已知边界

后续可增加真实样例覆盖、队列、持久历史；安装包已在 0.5.0 提供（未签名，仅 Apple 芯片），签名公证版待定。当前图形界面单任务，目录与已完成记录仅在会话内保留。新范围先更新 spec 和目录约定。B站 --quality 1080 会等待用户在专用浏览器登录并选择 1080P；默认 auto 不等待高清登录，按页面已提供清单选择。
抖音媒体组取页面最早观察到的组，并核对页面 ID、标题、视频时长及音视频组；需要更多视频验证推荐预加载等情况。
用户需在专用浏览器正常完成登录或网站验证。程序不自动处理验证码，不使用 Downie，不读取日常浏览器 Cookie。
同一浏览器配置一次只能运行一个任务。解析超时可通过 --timeout 调整到 10–600 秒。B站只选清单已提供的资源，t 参数忽略、p 参数保留；不支持 b23 短链和多片段 durl。
不要删除旧媒体或浏览器配置；删除需用户确认。不要把 Cookie、签名媒体网址写进日志或提交。

B站 quality 字段是初始画质而非上限；必须从清单实际提供的 DASH 条目选择。该回归案例已有测试。
