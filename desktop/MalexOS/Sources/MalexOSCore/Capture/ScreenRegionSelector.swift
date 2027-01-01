import AppKit
import Foundation

public struct ScreenRegionSelection: Equatable {
    public let rectInScreen: CGRect
    public let screenFrame: CGRect
    public let displayID: CGDirectDisplayID

    public init(rectInScreen: CGRect, screenFrame: CGRect, displayID: CGDirectDisplayID) {
        self.rectInScreen = rectInScreen
        self.screenFrame = screenFrame
        self.displayID = displayID
    }

    /// ScreenCaptureKit `sourceRect` uses a top-left origin in display points.
    public var sourceRect: CGRect {
        let localX = rectInScreen.minX - screenFrame.minX
        let localYFromBottom = rectInScreen.minY - screenFrame.minY
        let localYFromTop = screenFrame.height - localYFromBottom - rectInScreen.height
        let clampedX = min(max(0, localX), max(0, screenFrame.width - 1))
        let clampedY = min(max(0, localYFromTop), max(0, screenFrame.height - 1))
        let width = min(rectInScreen.width, screenFrame.width - clampedX)
        let height = min(rectInScreen.height, screenFrame.height - clampedY)
        return CGRect(x: clampedX, y: clampedY, width: max(1, width), height: max(1, height))
    }
}

/// Lightweight translucent fullscreen crosshair. Esc cancels. Never writes pixels to disk.
@MainActor
public final class ScreenRegionSelector {
    private var window: RegionOverlayWindow?
    private var continuation: CheckedContinuation<ScreenRegionSelection?, Never>?

    public init() {}

    public func selectRegion() async -> ScreenRegionSelection? {
        cancel()
        return await withCheckedContinuation { continuation in
            self.continuation = continuation
            self.present()
        }
    }

    public func cancel() {
        finish(nil)
    }

    private func present() {
        let screen = Self.resolvedOverlayScreen(
            mouseLocation: NSEvent.mouseLocation,
            screens: NSScreen.screens,
            main: NSScreen.main
        )
        guard let screen else {
            finish(nil)
            return
        }

        let window = RegionOverlayWindow(
            contentRect: screen.frame,
            styleMask: [.borderless],
            backing: .buffered,
            defer: false
        )
        window.isOpaque = false
        window.backgroundColor = .clear
        window.level = .screenSaver
        window.ignoresMouseEvents = false
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        window.isReleasedWhenClosed = false
        window.hasShadow = false
        window.acceptsMouseMovedEvents = true

        let view = RegionOverlayView(frame: NSRect(origin: .zero, size: screen.frame.size))
        view.onCancel = { [weak self] in
            self?.finish(nil)
        }
        view.onComplete = { [weak self] rectInView in
            guard let self else { return }
            let rectInScreen = window.convertToScreen(rectInView)
            let displayID = Self.displayID(for: screen) ?? CGMainDisplayID()
            self.finish(
                ScreenRegionSelection(
                    rectInScreen: rectInScreen,
                    screenFrame: screen.frame,
                    displayID: displayID
                )
            )
        }
        window.contentView = view
        window.setFrame(screen.frame, display: true)
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(view)
        NSCursor.crosshair.push()
        self.window = window
    }

    private func finish(_ selection: ScreenRegionSelection?) {
        if window != nil {
            NSCursor.pop()
        }
        window?.orderOut(nil)
        window = nil
        if let continuation {
            self.continuation = nil
            continuation.resume(returning: selection)
        }
    }

    public static func displayID(for screen: NSScreen) -> CGDirectDisplayID? {
        screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? CGDirectDisplayID
    }

    /// Screen whose AppKit frame contains `point`. Uses unflipped screen coordinates.
    public static func screenContaining(point: NSPoint, screens: [NSScreen]) -> NSScreen? {
        screens.first { NSMouseInRect(point, $0.frame, false) }
    }

    /// Pure frame hit-test used by tests and multi-monitor overlay placement.
    nonisolated public static func screenFrameContaining(point: CGPoint, frames: [CGRect]) -> CGRect? {
        frames.first { NSMouseInRect(NSPoint(x: point.x, y: point.y), $0, false) }
    }

    public static func resolvedOverlayScreen(
        mouseLocation: NSPoint,
        screens: [NSScreen],
        main: NSScreen?
    ) -> NSScreen? {
        screenContaining(point: mouseLocation, screens: screens) ?? main ?? screens.first
    }

    /// Unflipped overlay Y for the instruction pill, sitting below the notch / menu bar.
    nonisolated public static func instructionPillOriginY(
        boundsHeight: CGFloat,
        topSafeInset: CGFloat,
        pillHeight: CGFloat
    ) -> CGFloat {
        max(12, boundsHeight - topSafeInset - 12 - pillHeight)
    }
}

private final class RegionOverlayWindow: NSWindow {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func cancelOperation(_ sender: Any?) {
        (contentView as? RegionOverlayView)?.onCancel?()
    }
}

private final class RegionOverlayView: NSView {
    var onCancel: (() -> Void)?
    var onComplete: ((CGRect) -> Void)?

    private var dragStart: CGPoint?
    private var dragCurrent: CGPoint?
    private var cursorPoint: CGPoint?

    override var acceptsFirstResponder: Bool { true }
    override var isFlipped: Bool { false }

    override func updateTrackingAreas() {
        super.updateTrackingAreas()
        trackingAreas.forEach { removeTrackingArea($0) }
        addTrackingArea(
            NSTrackingArea(
                rect: bounds,
                options: [.activeAlways, .mouseMoved, .inVisibleRect],
                owner: self,
                userInfo: nil
            )
        )
    }

    override func draw(_ dirtyRect: NSRect) {
        NSColor.black.withAlphaComponent(0.42).setFill()
        bounds.fill()

        drawInstructionPill()

        if let rect = currentRect, rect.width >= 2, rect.height >= 2 {
            NSColor.clear.setFill()
            rect.fill(using: .copy)

            let outer = NSBezierPath(rect: rect.insetBy(dx: -1, dy: -1))
            ObsidianTokens.backgroundNS.setStroke()
            outer.lineWidth = 1
            outer.stroke()

            let inner = NSBezierPath(rect: rect)
            ObsidianTokens.primaryTextNS.setStroke()
            inner.lineWidth = 1.5
            inner.stroke()
        }

        drawDimensionPill()
    }

    override func mouseDown(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        dragStart = point
        dragCurrent = point
        cursorPoint = point
        needsDisplay = true
    }

    override func mouseMoved(with event: NSEvent) {
        cursorPoint = convert(event.locationInWindow, from: nil)
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        let point = convert(event.locationInWindow, from: nil)
        dragCurrent = point
        cursorPoint = point
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        dragCurrent = convert(event.locationInWindow, from: nil)
        guard let rect = currentRect, rect.width >= 12, rect.height >= 12 else {
            dragStart = nil
            dragCurrent = nil
            needsDisplay = true
            return
        }
        onComplete?(rect)
    }

    override func keyDown(with event: NSEvent) {
        if event.keyCode == 53 {
            onCancel?()
            return
        }
        super.keyDown(with: event)
    }

    private var currentRect: CGRect? {
        guard let dragStart, let dragCurrent else { return nil }
        let x = min(dragStart.x, dragCurrent.x)
        let y = min(dragStart.y, dragCurrent.y)
        let width = abs(dragCurrent.x - dragStart.x)
        let height = abs(dragCurrent.y - dragStart.y)
        return CGRect(x: x, y: y, width: width, height: height)
    }

    private func drawInstructionPill() {
        let text = "Drag region to snap · Esc to cancel"
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.systemFont(ofSize: 12, weight: .medium),
            .foregroundColor: ObsidianTokens.primaryTextNS
        ]
        let size = (text as NSString).size(withAttributes: attrs)
        let width = ceil(size.width) + 20
        let height: CGFloat = 28
        let x = bounds.midX - width / 2
        let topInset: CGFloat
        if let screen = window?.screen {
            topInset = max(screen.safeAreaInsets.top, screen.frame.maxY - screen.visibleFrame.maxY)
        } else {
            topInset = 0
        }
        let y = ScreenRegionSelector.instructionPillOriginY(
            boundsHeight: bounds.height,
            topSafeInset: topInset,
            pillHeight: height
        )
        let rect = NSRect(x: x, y: y, width: width, height: height)
        let path = NSBezierPath(roundedRect: rect, xRadius: 14, yRadius: 14)
        ObsidianTokens.surfaceNS.setFill()
        path.fill()
        ObsidianTokens.hairlineNS.setStroke()
        path.lineWidth = 1
        path.stroke()
        let textRect = NSRect(
            x: rect.minX + 10,
            y: rect.minY + (height - size.height) / 2,
            width: size.width,
            height: size.height
        )
        (text as NSString).draw(in: textRect, withAttributes: attrs)
    }

    private func drawDimensionPill() {
        guard let rect = currentRect, rect.width >= 2, rect.height >= 2, let cursorPoint else { return }
        let scale = window?.backingScaleFactor ?? 2
        let widthPx = ScreenOCRService.roundedPixelDimension(points: rect.width, scale: scale)
        let heightPx = ScreenOCRService.roundedPixelDimension(points: rect.height, scale: scale)
        let text = "\(widthPx) × \(heightPx) px"
        let attrs: [NSAttributedString.Key: Any] = [
            .font: NSFont.monospacedDigitSystemFont(ofSize: 11, weight: .medium),
            .foregroundColor: ObsidianTokens.primaryTextNS
        ]
        let size = (text as NSString).size(withAttributes: attrs)
        let pillWidth = ceil(size.width) + 16
        let pillHeight: CGFloat = 22
        var x = cursorPoint.x + 14
        var y = cursorPoint.y + 14
        x = min(max(4, x), bounds.maxX - pillWidth - 4)
        y = min(max(4, y), bounds.maxY - pillHeight - 4)
        let pill = NSRect(x: x, y: y, width: pillWidth, height: pillHeight)
        let path = NSBezierPath(roundedRect: pill, xRadius: 11, yRadius: 11)
        ObsidianTokens.surfaceNS.setFill()
        path.fill()
        ObsidianTokens.hairlineNS.setStroke()
        path.lineWidth = 1
        path.stroke()
        let textRect = NSRect(
            x: pill.minX + 8,
            y: pill.minY + (pillHeight - size.height) / 2,
            width: size.width,
            height: size.height
        )
        (text as NSString).draw(in: textRect, withAttributes: attrs)
    }
}
