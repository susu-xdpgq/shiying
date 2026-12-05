# ADR 0002 — 浏览器辅助的独立下载原型

2026-10-17，已采用。用户授权按方案直接开发。

普通 yt-dlp 抖音详情接口实测返回 403；正常 Chrome 可播放样例并加载独立音视频。选用 Playwright 控制本程序的独立 Chrome 配置，观察真实播放请求，再用项目内 FFmpeg 合并及解码检查。

依赖：playwright-core 负责正常浏览器启动/导航/媒体请求观察；ffmpeg-static 提供项目内可执行文件，不借用 Downie。替代方案：只用接口（当前样例失败）；Swift WKWebView（需要更多原生打包工作，后续可评估）。Chrome 已存在，不新增浏览器全局安装。

原型先证明端到端能力。禁止将此前手工下载文件或录制的固定 CDN URL当作运行时数据源。网站会变，需在报告中区分一次样例成功与长期稳定。

更新（2026-12-06）：ffmpeg-static 下载的二进制含 nonfree 组件、不可再分发，为制作安装包改为从 ffmpeg.org 源码编译 LGPL 版（app/macos/prepare-runtime.sh），见 spec.md 阶段六。
