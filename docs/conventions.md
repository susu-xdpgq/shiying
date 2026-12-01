# 目录与开发约定

- app/src/：可复用下载核心、CLI；使用 .mjs 和 Node.js 内置模块。
- app/src/page.mjs：两个站点共用的浏览器导航、读取超时与代理连接报错。
- app/src/bilibili.mjs：B站页面身份、分 P、播放清单解析；测试放 app/tests/bilibili.test.mjs，纳入 npm test。
- app/tests/：node:test 自动测试与本地媒体验证。
- app/macos/：原生 SwiftUI 源码、Info.plist 和本机构建脚本；不包含下载逻辑。
- app/macos/Shiying.swift：「拾影」原生界面（SwiftUI/AppKit）。
- app/macos/MakeIcon.swift：应用图标的原生矢量绘制源；构建时生成 build/Shiying.iconset 和应用内 ShiyingIcon.icns，不修改系统图标缓存。
- app/src/worker.mjs：原生界面的逐行 JSON IPC 入口，复用 core.mjs。
- app/src/mcp.mjs：给 AI agent 用的 MCP 服务（stdio），复用 core.mjs 和 worker.mjs 的校验；标准输出只写协议消息。测试 app/tests/mcp.test.mjs 纳入 npm test，不联网、不启动浏览器。
- build/：生成的「拾影.app」和 Swift 模块缓存，不提交；不自动删除。
- scratch/gui-validation/：本轮图形界面真实下载验收文件、界面截图与测试记录，不提交；不自动删除。
- app/package.json、app/package-lock.json：本地依赖和命令。
- app/node_modules/：只在本地安装，不提交。
- docs/：规格、决策、验收与交接，不保存 Cookie 或签名 URL。
- design/ui/：界面截图（README 配图），可提交；不放无关素材。
- scratch/browser-profile/：项目独立 Chrome 配置和登录状态；不提交、不读取日常 Chrome 配置。
- scratch/runs/<时间戳-随机ID>/：中间媒体与失败产物，保留，不自动删除。
- scratch/tests/：生成测试素材，保留，不自动删除。
- downloads/：已验证最终文件和 JSON 摘要，不提交；命名为标题-视频ID-任务ID.mp4，不覆盖。
- 根目录「开始下载.command」：双击启动本地 CLI。

命名：英文 snake/kebab case 文件名，JS camelCase；用户文案中文。
规范变更先更新本文件再新增目录。不得删除文件、改系统配置、安装全局依赖、推送或发布，除非用户另外授权。
外部 URL 不拼接成 shell 命令；子进程用参数数组。日志只写阶段、字节数、公开视频ID、摘要，不输出签名 URL/Cookie。

验证：cd app && npm test；npm run check；npm run test:media。真实网络：npm start -- --url '分享文字或链接'。每次功能变更先运行相应自动测试，再按需验证真实样例。
原生界面：在项目根运行 bash app/macos/build.sh；加 --install 时额外复制到 /Applications/拾影.app（仅替换同名旧副本）；IPC 测试纳入 npm test。桌面视觉和交互验收使用原生应用窗口。
