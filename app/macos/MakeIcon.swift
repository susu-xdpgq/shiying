import AppKit
import Foundation

let destination = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)
let sizes: [(String, Int)] = [
    ("icon_16x16", 16), ("icon_16x16@2x", 32),
    ("icon_32x32", 32), ("icon_32x32@2x", 64),
    ("icon_128x128", 128), ("icon_128x128@2x", 256),
    ("icon_256x256", 256), ("icon_256x256@2x", 512),
    ("icon_512x512", 512), ("icon_512x512@2x", 1024),
]
for (name, pixels) in sizes {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let transform = NSAffineTransform()
    transform.scale(by: CGFloat(pixels) / 1024)
    transform.concat()
    let tile = NSBezierPath(roundedRect: NSRect(x: 76, y: 76, width: 872, height: 872), xRadius: 196, yRadius: 196)
    NSGraphicsContext.saveGraphicsState()
    let shadow = NSShadow()
    shadow.shadowColor = NSColor.black.withAlphaComponent(0.22)
    shadow.shadowOffset = NSSize(width: 0, height: -10)
    shadow.shadowBlurRadius = 20
    shadow.set()
    NSColor(srgbRed: 0.10, green: 0.25, blue: 0.20, alpha: 1).setFill()
    tile.fill()
    NSGraphicsContext.restoreGraphicsState()
    // 墨绿：上深下略亮，克制渐变
    NSGradient(colors: [
        NSColor(srgbRed: 0.18, green: 0.40, blue: 0.32, alpha: 1),
        NSColor(srgbRed: 0.11, green: 0.27, blue: 0.21, alpha: 1),
    ])!.draw(in: tile, angle: 90)
    NSColor.white.withAlphaComponent(0.10).setStroke()
    tile.lineWidth = 3
    tile.stroke()

    let cream = NSColor(srgbRed: 0.95, green: 0.94, blue: 0.89, alpha: 1)
    // 画框：一帧画面
    let frame = NSBezierPath(roundedRect: NSRect(x: 252, y: 300, width: 520, height: 400), xRadius: 64, yRadius: 64)
    frame.lineWidth = 40
    cream.setStroke()
    frame.stroke()
    // 画框里的下箭头
    let arrow = NSBezierPath()
    arrow.move(to: NSPoint(x: 512, y: 600))
    arrow.line(to: NSPoint(x: 512, y: 410))
    arrow.move(to: NSPoint(x: 432, y: 486))
    arrow.line(to: NSPoint(x: 512, y: 406))
    arrow.line(to: NSPoint(x: 592, y: 486))
    arrow.lineWidth = 44
    arrow.lineCapStyle = .round
    arrow.lineJoinStyle = .round
    arrow.stroke()
    // 一点浅绿：那「一刻」
    NSColor(srgbRed: 0.62, green: 0.83, blue: 0.72, alpha: 1).setFill()
    NSBezierPath(ovalIn: NSRect(x: 724, y: 654, width: 92, height: 92)).fill()
    NSGraphicsContext.restoreGraphicsState()
    try bitmap.representation(using: .png, properties: [:])!.write(to: destination.appendingPathComponent(name + ".png"))
}
print("Generated native icon sizes 16–1024px")
