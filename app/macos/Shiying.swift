import SwiftUI
import AppKit

struct Configuration: Decodable {
    let projectRoot: String
    let nodePath: String
}
struct DownloadResult: Decodable, Identifiable {
    var id: String { output }
    let title: String
    let output: String
    let width: Int
    let height: Int
    let duration: Double
    let bytes: Int
    let hasAudio: Bool
    let fullDecodePassed: Bool
    var detail: String {
        let seconds = Int(duration.rounded())
        return "\(width) × \(height)  ·  \(seconds / 60):\(String(format: "%02d", seconds % 60))  ·  \(String(format: "%.1f", Double(bytes) / 1_000_000)) MB"
    }
}
struct WorkerEvent: Decodable {
    let type: String
    let phase: String?
    let message: String?
    let title: String?
    let bytes: Double?
    let totalBytes: Double?
    let trackIndex: Int?
    let trackCount: Int?
    let result: DownloadResult?
}

@MainActor final class DownloadModel: ObservableObject {
    @Published var input = ""
    @Published var quality = "auto"
    @Published var outputDirectory = ""
    @Published var isRunning = false
    @Published var phase = "idle"
    @Published var message = "支持抖音分享文字和 B站 BV 视频链接"
    @Published var title = "等待添加视频"
    @Published var bytes: Double = 0
    @Published var totalBytes: Double = 0
    @Published var trackIndex = 0
    @Published var trackCount = 0
    @Published var result: DownloadResult?
    @Published var history: [DownloadResult] = []
    var onStopped: (() -> Void)?
    private var process: Process?
    private var cancelled = false
    private var lastRequest: (String, String, String)?
    private var configuration: Configuration?

    init() {
        do {
            guard let url = Bundle.main.url(forResource: "configuration", withExtension: "json") else { throw CocoaError(.fileNoSuchFile) }
            let config = try JSONDecoder().decode(Configuration.self, from: Data(contentsOf: url))
            configuration = config
            outputDirectory = config.projectRoot + "/downloads"
        } catch { phase = "error"; message = "应用配置缺失，请在项目中重新构建应用。" }
    }
    var platform: String { Self.detectPlatform(input) }
    nonisolated static func detectPlatform(_ text: String) -> String {
        if text.contains("bilibili.com/video/BV") { return "B站" }
        if text.contains("douyin.com/") || text.contains("iesdouyin.com/") { return "抖音" }
        return "自动识别"
    }
    var canRetry: Bool { !isRunning && lastRequest != nil && ["error", "cancelled"].contains(phase) }
    var statusLabel: String {
        switch phase {
        case "browser": return "打开播放窗口"
        case "resolve": return "解析视频"
        case "resolved": return "准备下载"
        case "download": return "正在下载"
        case "verify": return "合并与完整性检查"
        case "complete": return "下载完成"
        case "cancelled": return "已取消"
        case "cancelling": return "正在取消"
        case "error": return "下载未完成"
        default: return "准备就绪"
        }
    }
    func paste() {
        if let value = NSPasteboard.general.string(forType: .string) { input = value }
    }
    func chooseDirectory() {
        let panel = NSOpenPanel()
        panel.title = "选择视频保存位置"
        panel.prompt = "保存到这里"
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.directoryURL = URL(fileURLWithPath: outputDirectory)
        if panel.runModal() == .OK, let url = panel.url { outputDirectory = url.path }
    }
    func start() {
        guard !isRunning else { return }
        guard !input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            phase = "error"; message = "先粘贴一个视频链接，再开始下载。"; return
        }
        if platform == "抖音" { quality = "auto" }
        lastRequest = (input, quality, outputDirectory)
        launch()
    }
    func retry() {
        guard let previous = lastRequest, !isRunning else { return }
        input = previous.0; quality = previous.1; outputDirectory = previous.2
        launch()
    }
    private func launch() {
        guard let config = configuration else { return }
        guard FileManager.default.isExecutableFile(atPath: config.nodePath),
              FileManager.default.fileExists(atPath: config.projectRoot + "/app/src/worker.mjs") else {
            phase = "error"; message = "没有找到运行环境。请保留原项目目录，或重新构建应用。"; return
        }
        let task = Process()
        let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        task.executableURL = URL(fileURLWithPath: config.nodePath)
        task.arguments = [config.projectRoot + "/app/src/worker.mjs"]
        task.currentDirectoryURL = URL(fileURLWithPath: config.projectRoot + "/app")
        task.standardInput = stdin; task.standardOutput = stdout; task.standardError = stderr
        phase = "browser"; message = "正在准备下载…"; title = "正在识别视频"
        result = nil; bytes = 0; totalBytes = 0; trackIndex = 0; trackCount = 0; cancelled = false
        do {
            let request = try JSONSerialization.data(withJSONObject: ["input": input, "quality": quality, "outputDir": outputDirectory])
            try task.run()
            process = task; isRunning = true
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                var buffer = Data()
                while true {
                    let chunk = stdout.fileHandleForReading.availableData
                    if chunk.isEmpty { break }
                    buffer.append(chunk)
                    while let index = buffer.firstIndex(of: 10) {
                        let line = Data(buffer[..<index]); buffer.removeSubrange(...index)
                        if let event = try? JSONDecoder().decode(WorkerEvent.self, from: line) {
                            DispatchQueue.main.async { self?.receive(event) }
                        }
                    }
                }
                task.waitUntilExit()
                DispatchQueue.main.async { self?.finished(exitCode: task.terminationStatus) }
            }
            DispatchQueue.global(qos: .utility).async {
                while !stderr.fileHandleForReading.availableData.isEmpty { /* Do not expose raw browser diagnostics. */ }
            }
            stdin.fileHandleForWriting.write(request + Data([10]))
            try? stdin.fileHandleForWriting.close()
        } catch {
            phase = "error"; message = "未能启动下载进程，请确认项目依赖已安装。"
            isRunning = false; process = nil
        }
    }
    private func receive(_ event: WorkerEvent) {
        switch event.type {
        case "progress":
            if !cancelled { phase = event.phase ?? phase; message = event.message ?? message }
            if let value = event.title { title = value }
            if let value = event.bytes { bytes = value; totalBytes = event.totalBytes ?? 0 }
            if let value = event.trackIndex { trackIndex = value }
            if let value = event.trackCount { trackCount = value }
        case "result":
            if let value = event.result {
                result = value; title = value.title; phase = "complete"
                message = "画面与音轨齐全，已通过整段文件检查。"
                history.insert(value, at: 0)
            }
        case "error", "cancelled": phase = event.type; message = event.message ?? "下载未完成，请重试。"
        default: break
        }
    }
    private func finished(exitCode: Int32) {
        isRunning = false; process = nil
        if !["complete", "error", "cancelled"].contains(phase) {
            phase = cancelled ? "cancelled" : "error"
            message = cancelled ? "已取消下载，可以重试。" : "下载进程提前结束，请重试。（\(exitCode)）"
        }
        let callback = onStopped; onStopped = nil; callback?()
    }
    func cancel() {
        guard isRunning, !cancelled else { return }
        cancelled = true; phase = "cancelling"; message = "正在停止下载并关闭播放窗口…"
        process?.interrupt()
    }
    func openFile(_ item: DownloadResult) {
        guard FileManager.default.fileExists(atPath: item.output) else {
            message = "文件已被移动或删除。"; return
        }
        if !NSWorkspace.shared.open(URL(fileURLWithPath: item.output)) {
            message = "系统未能打开视频，可通过 Finder 选择播放器。"
        }
    }
    func reveal(_ item: DownloadResult) { NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: item.output)]) }
    func openFolder() {
        let url = URL(fileURLWithPath: outputDirectory)
        if !NSWorkspace.shared.open(url) { message = "保存文件夹尚不存在，首次下载时会创建。" }
    }
}

@MainActor final class AppDelegate: NSObject, NSApplicationDelegate {
    weak var model: DownloadModel?
    func applicationDidFinishLaunching(_ notification: Notification) {
        if let icon = Bundle.main.url(forResource: "ShiyingIcon", withExtension: "icns") {
            NSApp.applicationIconImage = NSImage(contentsOf: icon)
        }
        // 预览用：open 拾影.app --args --dark / --light 可强制外观，默认跟随系统
        if CommandLine.arguments.contains("--dark") { NSApp.appearance = NSAppearance(named: .darkAqua) }
        if CommandLine.arguments.contains("--light") { NSApp.appearance = NSAppearance(named: .aqua) }
        NSApp.activate(ignoringOtherApps: true)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard let model, model.isRunning else { return .terminateNow }
        let alert = NSAlert()
        alert.messageText = "取消当前下载并退出？"
        alert.informativeText = "已完成的文件会保留，正在下载的任务将停止。"
        alert.addButton(withTitle: "继续下载")
        alert.addButton(withTitle: "取消并退出")
        if alert.runModal() != .alertSecondButtonReturn { return .terminateCancel }
        model.onStopped = { NSApp.reply(toApplicationShouldTerminate: true) }
        model.cancel()
        return .terminateLater
    }
}

// MARK: - Palette (墨绿 · 米白，跟随系统浅色 / 深色)

extension Color {
    static func dynamic(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(nsColor: NSColor(name: nil) { appearance in
            let hex = appearance.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
            return NSColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
                           green: CGFloat((hex >> 8) & 0xFF) / 255,
                           blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
        })
    }
}

enum Palette {
    static let paper = Color.dynamic(0xF2F1EA, 0x181B19)
    static let card = Color.dynamic(0xFCFBF7, 0x212522)
    static let subtle = Color.dynamic(0xE9E7DC, 0x2B302C)
    static let line = Color.dynamic(0xDEDCCF, 0x333934)
    static let ink = Color.dynamic(0x1F2620, 0xE8ECE6)
    static let secondary = Color.dynamic(0x757566, 0x9BA196)
    static let muted = Color.dynamic(0xA3A294, 0x6E756C)
    static let accent = Color.dynamic(0x245A47, 0x6FB79A)
    static let accentTint = Color.dynamic(0xDCEAE2, 0x24382F)
    static let onAccent = Color.dynamic(0xF3F8F4, 0x0F1A15)
    static let warn = Color.dynamic(0xB4532F, 0xE08A6A)
    static let warnTint = Color.dynamic(0xF6E4DA, 0x3A2A22)
}

// MARK: - Buttons

struct AccentButton: ButtonStyle {
    func makeBody(configuration: ButtonStyleConfiguration) -> some View { AccentLabel(configuration: configuration) }
    private struct AccentLabel: View {
        let configuration: ButtonStyleConfiguration
        @Environment(\.isEnabled) private var enabled
        var body: some View {
            configuration.label
                .font(.system(size: 13, weight: .semibold))
                .foregroundColor(Palette.onAccent)
                .padding(.horizontal, 15).padding(.vertical, 8)
                .background(Palette.accent.opacity(enabled ? (configuration.isPressed ? 0.82 : 1) : 0.35),
                            in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                .contentShape(Rectangle())
        }
    }
}

struct QuietButton: ButtonStyle {
    func makeBody(configuration: ButtonStyleConfiguration) -> some View {
        configuration.label
            .font(.system(size: 12, weight: .medium))
            .foregroundColor(Palette.ink)
            .padding(.horizontal, 11).padding(.vertical, 6)
            .background(Palette.subtle.opacity(configuration.isPressed ? 0.6 : 1),
                        in: RoundedRectangle(cornerRadius: 8, style: .continuous))
            .contentShape(Rectangle())
    }
}

// 细进度条：有数值时显示比例，没有时一段墨绿来回滑动
struct LineProgress: View {
    var value: Double?
    @State private var offset: CGFloat = 0
    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Palette.subtle)
                if let value {
                    Capsule().fill(Palette.accent)
                        .frame(width: max(4, geo.size.width * value))
                        .animation(.easeOut(duration: 0.25), value: value)
                } else {
                    Capsule().fill(Palette.accent)
                        .frame(width: geo.size.width * 0.28)
                        .offset(x: geo.size.width * 0.72 * offset)
                        .onAppear {
                            withAnimation(.easeInOut(duration: 1.0).repeatForever(autoreverses: true)) { offset = 1 }
                        }
                }
            }
            .clipShape(Capsule())
        }
        .frame(height: 4)
    }
}

// MARK: - Content

struct ContentView: View {
    @ObservedObject var model: DownloadModel
    @FocusState private var inputFocused: Bool
    @State private var clipboardLink: String?

    var body: some View {
        ZStack {
            Palette.paper.ignoresSafeArea()
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    header
                    composer.padding(.top, 26)
                    optionsRow.padding(.top, 12)
                    taskCard.padding(.top, 26)
                    history.padding(.top, 22)
                }
                .padding(.horizontal, 40).padding(.top, 46).padding(.bottom, 32)
                .frame(maxWidth: 660)
                .frame(maxWidth: .infinity)
            }
        }
        .frame(minWidth: 560, minHeight: 480)
        .tint(Palette.accent)
        .animation(.easeOut(duration: 0.2), value: clipboardLink)
        .onAppear { checkClipboard(); inputFocused = true }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in checkClipboard() }
        .onChange(of: model.input) { _ in checkClipboard() }
        .onChange(of: model.platform) { value in if value != "B站" { model.quality = "auto" } }
    }

    // 标题与保存位置
    private var header: some View {
        HStack(alignment: .firstTextBaseline) {
            VStack(alignment: .leading, spacing: 6) {
                Text("拾影").font(.system(size: 28, weight: .semibold)).foregroundColor(Palette.ink)
                Text("下载抖音和 B站视频，需要先登录账号。").font(.system(size: 13)).foregroundColor(Palette.secondary)
            }
            Spacer()
            Menu {
                Button("打开保存文件夹") { model.openFolder() }
                Button("更改保存位置…") { model.chooseDirectory() }.disabled(model.isRunning)
            } label: {
                HStack(spacing: 5) {
                    Image(systemName: "folder")
                    Text(folderName).lineLimit(1)
                }.font(.system(size: 12)).foregroundColor(Palette.secondary)
            }
            .menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize()
            .help("保存到 " + model.outputDirectory)
        }
    }

    private var folderName: String {
        let name = URL(fileURLWithPath: model.outputDirectory).lastPathComponent
        return name.isEmpty ? "保存位置" : name
    }

    // 链接输入
    private var composer: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .center, spacing: 10) {
                platformTag
                TextField("粘贴抖音分享文字或 B站视频链接", text: $model.input, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .foregroundColor(Palette.ink)
                    .lineLimit(1...3)
                    .focused($inputFocused)
                    .disabled(model.isRunning)
                    .onSubmit { model.start() }
                    .accessibilityLabel("视频链接输入框")
                Button { model.start() } label: {
                    HStack(spacing: 5) { Image(systemName: "arrow.down"); Text("下载") }
                }
                .buttonStyle(AccentButton())
                .keyboardShortcut(.return, modifiers: .command)
                .disabled(model.isRunning || trimmedInput.isEmpty)
            }
            .padding(.leading, 12).padding(.trailing, 7).padding(.vertical, 7)
            if let link = clipboardLink {
                Divider().overlay(Palette.line)
                HStack(spacing: 8) {
                    Image(systemName: "doc.on.clipboard").foregroundColor(Palette.secondary)
                    Text("剪贴板里有一个\(DownloadModel.detectPlatform(link))链接")
                        .foregroundColor(Palette.secondary)
                    Spacer()
                    Button("粘贴") { model.input = link; clipboardLink = nil }
                        .buttonStyle(.borderless).foregroundColor(Palette.accent)
                }
                .font(.system(size: 12))
                .padding(.horizontal, 14).padding(.vertical, 9)
                .transition(.opacity)
            }
        }
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 13, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 13, style: .continuous)
            .stroke(inputFocused ? Palette.accent.opacity(0.55) : Palette.line, lineWidth: 1))
    }

    @ViewBuilder private var platformTag: some View {
        if model.platform == "自动识别" {
            Image(systemName: "link").font(.system(size: 13)).foregroundColor(Palette.muted).frame(width: 20)
        } else {
            Text(model.platform).font(.system(size: 11, weight: .semibold)).foregroundColor(Palette.accent)
                .padding(.horizontal, 7).padding(.vertical, 3)
                .background(Palette.accentTint, in: RoundedRectangle(cornerRadius: 6, style: .continuous))
        }
    }

    // 画质（仅 B站）与登录提示
    @ViewBuilder private var optionsRow: some View {
        if model.platform == "B站" {
            HStack(spacing: 12) {
                Picker("画质", selection: $model.quality) {
                    Text("自动").tag("auto")
                    Text("1080P").tag("1080")
                }
                .pickerStyle(.segmented).labelsHidden().frame(width: 150).disabled(model.isRunning)
                Text(model.quality == "1080" ? "1080P 需要登录 B站账号" : "按页面当前提供的画质下载")
                    .font(.system(size: 12)).foregroundColor(Palette.secondary)
                Spacer()
            }
        } else {
            Text("⌘↩ 开始下载").font(.system(size: 11)).foregroundColor(Palette.muted)
        }
    }

    // 任务卡
    private var taskCard: some View {
        Group {
            if model.isRunning { runningView }
            else if let result = model.result, model.phase == "complete" { completeView(result) }
            else if ["error", "cancelled"].contains(model.phase) { problemView }
            else { idleView }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Palette.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Palette.line, lineWidth: 1))
    }

    private var idleView: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("怎么用").font(.system(size: 12, weight: .semibold)).foregroundColor(Palette.secondary)
            HStack(alignment: .top, spacing: 12) {
                step(1, "粘贴链接", "抖音分享文字或 B站 BV 链接")
                step(2, "登录账号", "在自动打开的浏览器里登录，之后会记住")
                step(3, "保存视频", "画面和声音齐全的 MP4")
            }
        }
    }

    private func step(_ number: Int, _ title: String, _ detail: String) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            Text("\(number)").font(.system(size: 11, weight: .semibold)).foregroundColor(Palette.accent)
                .frame(width: 20, height: 20).background(Palette.accentTint, in: Circle())
            Text(title).font(.system(size: 13, weight: .medium)).foregroundColor(Palette.ink).padding(.top, 3)
            Text(detail).font(.system(size: 11)).foregroundColor(Palette.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }

    private var stepIndex: Int {
        switch model.phase {
        case "download": return 1
        case "verify": return 2
        case "complete": return 3
        default: return 0
        }
    }

    private var runningView: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 12) {
                thumbnail(symbol: "film", tint: Palette.accentTint, color: Palette.accent)
                VStack(alignment: .leading, spacing: 4) {
                    Text(model.title).font(.system(size: 13, weight: .medium)).foregroundColor(Palette.ink).lineLimit(1)
                    Text(model.message).font(.system(size: 12)).foregroundColor(Palette.secondary).lineLimit(2)
                }
                Spacer(minLength: 8)
                Button(model.phase == "cancelling" ? "正在取消…" : "取消") { model.cancel() }
                    .buttonStyle(QuietButton()).disabled(model.phase == "cancelling")
            }
            LineProgress(value: model.phase == "download" && model.totalBytes > 0
                         ? min(model.bytes / model.totalBytes, 1) : nil)
            HStack(spacing: 14) {
                ForEach(Array(["解析", "下载", "校验"].enumerated()), id: \.offset) { index, name in
                    HStack(spacing: 5) {
                        Circle().fill(index <= stepIndex ? Palette.accent : Palette.line).frame(width: 6, height: 6)
                        Text(name).foregroundColor(index == stepIndex ? Palette.ink : Palette.muted)
                    }
                }
                Spacer()
                if model.phase == "download" && model.totalBytes > 0 {
                    Text(String(format: "%.1f / %.1f MB", model.bytes / 1_000_000, model.totalBytes / 1_000_000))
                        .monospacedDigit().foregroundColor(Palette.secondary)
                }
            }.font(.system(size: 11))
        }
    }

    private var problemView: some View {
        HStack(alignment: .top, spacing: 12) {
            thumbnail(symbol: model.phase == "cancelled" ? "stop.circle" : "exclamationmark.triangle",
                      tint: Palette.warnTint, color: Palette.warn)
            VStack(alignment: .leading, spacing: 4) {
                Text(model.statusLabel).font(.system(size: 13, weight: .medium)).foregroundColor(Palette.ink)
                Text(model.message).font(.system(size: 12)).foregroundColor(Palette.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            if model.canRetry {
                Button("重试") { model.retry() }.buttonStyle(QuietButton())
            }
        }
    }

    private func completeView(_ result: DownloadResult) -> some View {
        HStack(alignment: .center, spacing: 12) {
            thumbnail(symbol: "checkmark", tint: Palette.accentTint, color: Palette.accent)
            VStack(alignment: .leading, spacing: 4) {
                Text(result.title).font(.system(size: 13, weight: .medium)).foregroundColor(Palette.ink).lineLimit(1)
                Text("已保存 · " + result.detail).font(.system(size: 12)).foregroundColor(Palette.secondary).monospacedDigit()
            }
            Spacer(minLength: 8)
            Button { model.reveal(result) } label: { Image(systemName: "folder") }
                .buttonStyle(QuietButton()).help("在 Finder 中显示").accessibilityLabel("在 Finder 中显示")
            Button { model.openFile(result) } label: {
                HStack(spacing: 4) { Image(systemName: "play.fill"); Text("播放") }
            }.buttonStyle(AccentButton())
        }
    }

    private func thumbnail(symbol: String, tint: Color, color: Color) -> some View {
        Image(systemName: symbol).font(.system(size: 15, weight: .medium)).foregroundColor(color)
            .frame(width: 52, height: 36)
            .background(tint, in: RoundedRectangle(cornerRadius: 8, style: .continuous))
    }

    // 本次已完成
    @ViewBuilder private var history: some View {
        let earlier = Array(model.history.dropFirst().prefix(5))
        if !earlier.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                Text("本次已完成").font(.system(size: 11, weight: .semibold)).foregroundColor(Palette.muted)
                    .padding(.bottom, 6)
                ForEach(earlier) { item in
                    Divider().overlay(Palette.line)
                    HStack(spacing: 10) {
                        Image(systemName: "checkmark").font(.system(size: 11, weight: .semibold)).foregroundColor(Palette.accent)
                        Text(item.title).font(.system(size: 12)).foregroundColor(Palette.ink).lineLimit(1)
                        Spacer(minLength: 8)
                        Text(item.detail).font(.system(size: 11)).foregroundColor(Palette.muted).monospacedDigit()
                        Button { model.openFile(item) } label: { Image(systemName: "play") }.buttonStyle(.borderless).help("播放")
                        Button { model.reveal(item) } label: { Image(systemName: "folder") }.buttonStyle(.borderless).help("在 Finder 中显示")
                    }
                    .foregroundColor(Palette.secondary)
                    .padding(.vertical, 9)
                }
            }
        }
    }

    private var trimmedInput: String { model.input.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func checkClipboard() {
        guard trimmedInput.isEmpty, !model.isRunning,
              let text = NSPasteboard.general.string(forType: .string),
              DownloadModel.detectPlatform(text) != "自动识别" else { clipboardLink = nil; return }
        clipboardLink = text
    }
}

@main struct ShiyingApp: App {
    @NSApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    @StateObject private var model = DownloadModel()
    var body: some Scene {
        Window("拾影", id: "main") {
            ContentView(model: model).onAppear { delegate.model = model }
        }
        .defaultSize(width: 620, height: 540)
        .windowStyle(.hiddenTitleBar)
        .windowResizability(.contentMinSize)
        .commands { CommandGroup(replacing: .newItem) {} }
    }
}
