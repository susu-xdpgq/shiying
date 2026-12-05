import AppKit
import Foundation

// Usage: MakeDMGBackground <output-dir> <width> <height> <app-x> <apps-x> <icon-y> <icon-size>
// Coordinates are Finder points from the window's top-left; icon x/y are icon centers (as in Finder's "position").
// Writes background.png (1x) and background@2x.png into <output-dir>.
let args = CommandLine.arguments
guard args.count == 8, let width = Double(args[2]), let height = Double(args[3]), let appX = Double(args[4]),
      let appsX = Double(args[5]), let iconY = Double(args[6]), let iconSize = Double(args[7]) else {
    FileHandle.standardError.write("usage: MakeDMGBackground <output-dir> <width> <height> <app-x> <apps-x> <icon-y> <icon-size>\n".data(using: .utf8)!)
    exit(2)
}
let destination = URL(fileURLWithPath: args[1], isDirectory: true)
try FileManager.default.createDirectory(at: destination, withIntermediateDirectories: true)

func color(_ hex: UInt32) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
}
// Same palette as the light theme in Shiying.swift.
let paper = color(0xF2F1EA), ink = color(0x1F2620), secondary = color(0x757566), accent = color(0x245A47)

func draw(scale: Double, name: String) throws {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(width * scale), pixelsHigh: Int(height * scale),
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    bitmap.size = NSSize(width: width, height: height)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let y = { (top: Double) in height - top } // Finder top-left → AppKit bottom-left

    paper.setFill()
    NSRect(x: 0, y: 0, width: width, height: height).fill()

    // Arrow between the two icons.
    let gap = 28.0
    let start = appX + iconSize / 2 + gap, end = appsX - iconSize / 2 - gap
    let arrow = NSBezierPath()
    arrow.move(to: NSPoint(x: start, y: y(iconY)))
    arrow.line(to: NSPoint(x: end, y: y(iconY)))
    arrow.move(to: NSPoint(x: end - 16, y: y(iconY) + 16))
    arrow.line(to: NSPoint(x: end, y: y(iconY)))
    arrow.line(to: NSPoint(x: end - 16, y: y(iconY) - 16))
    arrow.lineWidth = 5
    arrow.lineCapStyle = .round
    arrow.lineJoinStyle = .round
    accent.setStroke()
    arrow.stroke()

    // Instructions below the icon labels.
    let centered = NSMutableParagraphStyle()
    centered.alignment = .center
    func text(_ string: String, size: CGFloat, weight: NSFont.Weight, color: NSColor, top: Double) {
        let attributes: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color, .paragraphStyle: centered,
        ]
        let line = NSAttributedString(string: string, attributes: attributes)
        let lineHeight = line.size().height
        line.draw(in: NSRect(x: 0, y: y(top) - lineHeight, width: width, height: lineHeight))
    }
    let textTop = iconY + iconSize / 2 + 52
    text("把「拾影」拖到右边的「应用程序」", size: 16, weight: .semibold, color: ink, top: textTop)
    text("装好后从「应用程序」里打开，不要在这个窗口里直接双击", size: 12, weight: .regular, color: secondary, top: textTop + 28)

    NSGraphicsContext.restoreGraphicsState()
    try bitmap.representation(using: .png, properties: [:])!.write(to: destination.appendingPathComponent(name))
}
try draw(scale: 1, name: "background.png")
try draw(scale: 2, name: "background@2x.png")
print("Generated DMG background \(Int(width))×\(Int(height))")
