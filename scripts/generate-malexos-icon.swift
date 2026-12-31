#!/usr/bin/env swift
import AppKit
import CoreGraphics
import Foundation
import ImageIO
import UniformTypeIdentifiers

let outputPath: String = {
    if CommandLine.arguments.count >= 2 {
        return CommandLine.arguments[1]
    }
    return FileManager.default.currentDirectoryPath + "/MalexOS-icon-1024.png"
}()

let size = 1024
let colorSpace = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(
    data: nil,
    width: size,
    height: size,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: colorSpace,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
) else {
    fputs("Could not create icon bitmap context.\n", stderr)
    exit(1)
}

func rgb(_ hex: UInt32, alpha: CGFloat = 1) -> CGColor {
    let r = CGFloat((hex >> 16) & 0xFF) / 255
    let g = CGFloat((hex >> 8) & 0xFF) / 255
    let b = CGFloat(hex & 0xFF) / 255
    return CGColor(colorSpace: colorSpace, components: [r, g, b, alpha])!
}

ctx.setAllowsAntialiasing(true)
ctx.setShouldAntialias(true)
ctx.interpolationQuality = .high
ctx.clear(CGRect(x: 0, y: 0, width: size, height: size))

// Rounded-square background matching src/app/icon.tsx (112/512 → 224/1024).
let canvas = CGRect(x: 0, y: 0, width: CGFloat(size), height: CGFloat(size))
let corner: CGFloat = 224
ctx.addPath(CGPath(roundedRect: canvas, cornerWidth: corner, cornerHeight: corner, transform: nil))
ctx.setFillColor(rgb(0x0E0E0E))
ctx.fillPath()

// Outer ring: 352/512 → 704/1024, 8px stroke → 16px.
let ringDiameter: CGFloat = 704
let ringRect = CGRect(
    x: (CGFloat(size) - ringDiameter) / 2,
    y: (CGFloat(size) - ringDiameter) / 2,
    width: ringDiameter,
    height: ringDiameter
)

ctx.saveGState()
ctx.addEllipse(in: ringRect.insetBy(dx: 8, dy: 8))
ctx.clip()
let gradientColors = [rgb(0x201F20), rgb(0x0E0E0E)] as CFArray
if let gradient = CGGradient(colorsSpace: colorSpace, colors: gradientColors, locations: [0, 0.72]) {
    ctx.drawRadialGradient(
        gradient,
        startCenter: CGPoint(x: CGFloat(size) / 2, y: CGFloat(size) / 2),
        startRadius: 0,
        endCenter: CGPoint(x: CGFloat(size) / 2, y: CGFloat(size) / 2),
        endRadius: ringDiameter / 2,
        options: [.drawsAfterEndLocation]
    )
}
ctx.restoreGState()

ctx.setStrokeColor(rgb(0x2A292D))
ctx.setLineWidth(16)
ctx.strokeEllipse(in: ringRect.insetBy(dx: 8, dy: 8))

// Inner disc: 96/512 → 192/1024.
let discDiameter: CGFloat = 192
let discRect = CGRect(
    x: (CGFloat(size) - discDiameter) / 2,
    y: (CGFloat(size) - discDiameter) / 2,
    width: discDiameter,
    height: discDiameter
)
ctx.setFillColor(rgb(0xE5E5E7))
ctx.fillEllipse(in: discRect)

guard let image = ctx.makeImage() else {
    fputs("Could not render icon image.\n", stderr)
    exit(1)
}

let url = URL(fileURLWithPath: outputPath)
try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
guard let destination = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
    fputs("Could not create PNG destination at \(outputPath).\n", stderr)
    exit(1)
}
CGImageDestinationAddImage(destination, image, nil)
guard CGImageDestinationFinalize(destination) else {
    fputs("Could not write PNG to \(outputPath).\n", stderr)
    exit(1)
}

print(outputPath)
