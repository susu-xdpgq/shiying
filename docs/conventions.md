# 目录与开发约定

- app/src/：可复用下载核心、CLI；使用 .mjs 和 Node.js 内置模块。
- app/src/page.mjs：两个站点共用的浏览器导航、读取超时与代理连接报错。
- app/src/bilibili.mjs：B站页面身份、分 P、播放清单解析；测试放 app/tests/bilibili.test.mjs，纳入 npm test。
- app/tests/：node:test 自动测试与本地媒体验证。
- app/macos/：原生 SwiftUI 源码、Info.plist、构建脚本 build.sh（--install 装进「应用程序」，--dmg 出安装包）和运行环境准备脚本 prepare-runtime.sh；不包含下载逻辑。
- app/vendor/：prepare-runtime.sh 生成的 ffmpeg（LGPL）、Node 官方发布包及源码缓存，不提交；media.mjs 只调用 app/vendor/ffmpeg。
- app/macos/Shiying.swift：「拾影」原生界面（SwiftUI/AppKit）。
- app/macos/MakeIcon.swift：应用图标的原生矢量绘制源；构建时生成 build/Shiying.iconset 和应用内 ShiyingIcon.icns，不修改系统图标缓存。
- app/macos/MakeDMGBackground.swift：安装包窗口背景（拾影图标 → 箭头 → 「应用程序」）的原生绘制源；build.sh --dmg 生成 1x/2x 合成的 background.tiff，放进 dmg 的隐藏目录 .background/，由访达脚本设定窗口大小与两个图标的位置。背景尺寸和图标坐标只在 build.sh 里定义一次，绘制脚本从参数读取。
- app/src/worker.mjs：原生界面的逐行 JSON IPC 入口，复用 core.mjs。
- app/src/mcp.mjs：给 AI agent 用的 MCP 服务（stdio），复用 core.mjs 和 worker.mjs 的校验；标准输出只写协议消息。测试 app/tests/mcp.test.mjs 纳入 npm test，不联网、不启动浏览器。
- build/：生成的「拾影.app」、Shiying-<版本>-macOS-arm64.dmg 及其 .sha256、Swift 模块缓存，不提交；不自动删除。
- 应用包结构：Contents/MacOS/ 放 Shiying、node、ffmpeg；Resources/runtime/ 放 package.json、src/、node_modules/、vendor/ffmpeg（链接到 MacOS/ffmpeg）；Resources/licenses/ 放第三方许可证。
- scratch/gui-validation/：本轮图形界面真实下载验收文件、界面截图与测试记录，不提交；不自动删除。
- app/package.json、app/package-lock.json：本地依赖和命令。
- app/node_modules/：只在本地安装，不提交。
- docs/：规格、决策、验收与交接，不保存 Cookie 或签名 URL。
- design/ui/：界面截图（README 配图），可提交；不放无关素材。
- ~/Library/Application Support/Shiying/browser-profile/：独立 Chrome 配置和登录状态（应用、命令行、MCP 共用），不读取日常 Chrome 配置。
- ~/Library/Caches/Shiying/runs/<时间戳-随机ID>/：每次任务的中间媒体与诊断。成功交付成片和 JSON 后由 core.mjs 删除本次目录；失败、取消的保留，不自动删除；不清理其他任务的目录。
- scratch/tests/：生成测试素材，保留，不自动删除。
- ~/Downloads/拾影/：默认下载位置（core.mjs 的 defaultOutputDir 与 Shiying.swift 的默认目录必须一致）；命名为标题-视频ID-任务ID.mp4，旁边是 JSON 摘要，不覆盖。项目里旧的 downloads/、scratch/browser-profile/、scratch/runs/ 已不再写入，保留不删。
- 根目录「开始下载.command」：双击启动本地 CLI。

命名：英文 snake/kebab case 文件名，JS camelCase；用户文案中文。
规范变更先更新本文件再新增目录。不得删除文件、改系统配置、安装全局依赖、推送或发布，除非用户另外授权。
外部 URL 不拼接成 shell 命令；子进程用参数数组。日志只写阶段、字节数、公开视频ID、摘要，不输出签名 URL/Cookie。

运行环境：首次或 vendor 缺失时运行 bash app/macos/prepare-runtime.sh。
验证：cd app && npm test；npm run check；npm run test:media。真实网络：npm start -- --url '分享文字或链接'。每次功能变更先运行相应自动测试，再按需验证真实样例。
原生界面：在项目根运行 bash app/macos/build.sh；加 --install 时额外复制到 /Applications/拾影.app（仅替换同名旧副本）；IPC 测试纳入 npm test。桌面视觉和交互验收使用原生应用窗口。
