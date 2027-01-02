#!/usr/bin/env swift
// MalexOS Local Dev Utility — Native AXUIElement + CoreGraphics UI Controller
// NOT bundled into MalexOS.app. For local Intel/Apple Silicon macOS UI verification.
//
// Compile for fast repeated invocations:
//   mkdir -p .local/bin
//   swiftc -O scripts/mac-ui-ctl.swift -o .local/bin/mac-ui-ctl
//
// Usage:
//   mac-ui-ctl windows [--app <name>] [--json]
//   mac-ui-ctl tree --app <name> [--all] [--max-depth <n>] [--json]
//   mac-ui-ctl click-label --app <name> <label> [--index <n>] [--exact] [--force-mouse] [--json]
//   mac-ui-ctl click <x> <y> [--double]
//   mac-ui-ctl rclick <x> <y>
//   mac-ui-ctl key <combo>           (e.g. cmd+shift+v, opt+space, cmd+,, escape)
//   mac-ui-ctl screenshot <path> [--window-id <id> | --app <name> | --rect <x,y,w,h>]

import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

// MARK: - Output Models

struct RectDTO: Codable {
    let x: Double
    let y: Double
    let w: Double
    let h: Double
}

struct WindowInfoDTO: Codable {
    let id: UInt32
    let pid: Int32
    let owner: String
    let title: String
    let layer: Int
    let bounds: RectDTO
}

struct AXNodeDTO: Codable {
    let index: Int
    let depth: Int
    let role: String
    let subrole: String?
    let title: String?
    let description: String?
    let identifier: String?
    let value: String?
    let enabled: Bool?
    let actions: [String]
    let bounds: RectDTO?
    let centerX: Double?
    let centerY: Double?

    var bestLabel: String {
        for candidate in [title, description, identifier, value] {
            if let trimmed = candidate?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty {
                return trimmed
            }
        }
        return ""
    }
}

struct AXElementHit {
    let element: AXUIElement
    let dto: AXNodeDTO
}

struct ClickLabelResultDTO: Codable {
    let ok: Bool
    let app: String
    let query: String
    let method: String
    let matched: AXNodeDTO
}

// MARK: - Helpers

func fail(_ message: String, code: Int32 = 1) -> Never {
    FileHandle.standardError.write(Data("error: \(message)\n".utf8))
    exit(code)
}

func emitJSON<T: Encodable>(_ value: T) {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
    guard let data = try? encoder.encode(value), let text = String(data: data, encoding: .utf8) else {
        fail("Failed to encode JSON output.")
    }
    print(text)
}

func requireAccessibilityTrust() {
    guard AXIsProcessTrusted() else {
        fail(
            "Accessibility permission is not granted to this terminal/runner. "
            + "Enable your terminal app in System Settings → Privacy & Security → Accessibility and retry.",
            code: 2
        )
    }
}

func findRunningApp(named query: String) -> NSRunningApplication? {
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !needle.isEmpty else { return nil }
    let apps = NSWorkspace.shared.runningApplications.filter { !$0.isTerminated }
    if let exact = apps.first(where: {
        ($0.localizedName?.lowercased() == needle) || ($0.bundleIdentifier?.lowercased() == needle)
    }) {
        return exact
    }
    return apps.first(where: {
        ($0.localizedName?.lowercased().contains(needle) == true)
            || ($0.bundleIdentifier?.lowercased().contains(needle) == true)
    })
}

func listOnScreenWindows(appFilter: String?) -> [WindowInfoDTO] {
    let options: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
    guard let rawList = CGWindowListCopyWindowInfo(options, kCGNullWindowID) as? [[String: Any]] else {
        return []
    }
    let needle = appFilter?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    var results: [WindowInfoDTO] = []
    for entry in rawList {
        let owner = (entry[kCGWindowOwnerName as String] as? String) ?? ""
        if let needle, !needle.isEmpty, !owner.lowercased().contains(needle) {
            continue
        }
        let id = (entry[kCGWindowNumber as String] as? NSNumber)?.uint32Value ?? 0
        let pid = (entry[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value ?? 0
        let title = (entry[kCGWindowName as String] as? String) ?? ""
        let layer = (entry[kCGWindowLayer as String] as? NSNumber)?.intValue ?? 0
        var rect = CGRect.zero
        if let dict = entry[kCGWindowBounds as String] as? NSDictionary {
            _ = CGRectMakeWithDictionaryRepresentation(dict, &rect)
        }
        results.append(WindowInfoDTO(
            id: id,
            pid: pid,
            owner: owner,
            title: title,
            layer: layer,
            bounds: RectDTO(
                x: rect.origin.x.rounded(),
                y: rect.origin.y.rounded(),
                w: rect.size.width.rounded(),
                h: rect.size.height.rounded()
            )
        ))
    }
    return results
}

// MARK: - AXUIElement Inspection

let interactiveRoles: Set<String> = [
    kAXButtonRole as String,
    "AXTab",
    kAXRadioButtonRole as String,
    kAXCheckBoxRole as String,
    "AXSwitch",
    kAXMenuItemRole as String,
    kAXMenuBarItemRole as String,
    kAXPopUpButtonRole as String,
    kAXComboBoxRole as String,
    kAXTextFieldRole as String,
    kAXTextAreaRole as String,
    "AXSecureTextField",
    "AXSearchField",
    "AXLink",
    kAXSliderRole as String,
    kAXIncrementorRole as String,
    kAXDisclosureTriangleRole as String,
    "AXSegmentedControl",
    kAXTabGroupRole as String
]

func axCopyValue(_ element: AXUIElement, _ attribute: String) -> AnyObject? {
    var value: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(element, attribute as CFString, &value)
    guard err == .success, let value else { return nil }
    return value
}

func axString(_ element: AXUIElement, _ attribute: String) -> String? {
    guard let raw = axCopyValue(element, attribute) else { return nil }
    if let s = raw as? String {
        let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : String(trimmed.prefix(160))
    }
    if let n = raw as? NSNumber {
        return n.stringValue
    }
    return nil
}

func axBool(_ element: AXUIElement, _ attribute: String) -> Bool? {
    guard let raw = axCopyValue(element, attribute) else { return nil }
    if let n = raw as? NSNumber { return n.boolValue }
    return nil
}

func axBounds(_ element: AXUIElement) -> CGRect? {
    guard let posVal = axCopyValue(element, kAXPositionAttribute as String),
          let sizeVal = axCopyValue(element, kAXSizeAttribute as String),
          CFGetTypeID(posVal) == AXValueGetTypeID(),
          CFGetTypeID(sizeVal) == AXValueGetTypeID()
    else { return nil }
    var point = CGPoint.zero
    var size = CGSize.zero
    let okPos = AXValueGetValue(posVal as! AXValue, .cgPoint, &point)
    let okSize = AXValueGetValue(sizeVal as! AXValue, .cgSize, &size)
    guard okPos && okSize && size.width > 0 && size.height > 0 else { return nil }
    return CGRect(origin: point, size: size)
}

func axActions(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    let err = AXUIElementCopyActionNames(element, &names)
    guard err == .success, let list = names as? [String] else { return [] }
    return list
}

func axChildren(_ element: AXUIElement) -> [AXUIElement] {
    var out: [AXUIElement] = []
    for attr in [kAXChildrenAttribute as String, kAXVisibleChildrenAttribute as String] {
        if let raw = axCopyValue(element, attr) as? [AXUIElement], !raw.isEmpty {
            out = raw
            break
        }
    }
    return out
}

func collectAXElements(
    app: NSRunningApplication,
    includeAllRoles: Bool,
    maxDepth: Int = 14,
    maxNodes: Int = 2500
) -> [AXElementHit] {
    let appElement = AXUIElementCreateApplication(app.processIdentifier)
    var roots: [AXUIElement] = []
    if let focused = axCopyValue(appElement, kAXFocusedWindowAttribute as String),
       CFGetTypeID(focused) == AXUIElementGetTypeID()
    {
        roots.append(focused as! AXUIElement)
    }
    if let windows = axCopyValue(appElement, kAXWindowsAttribute as String) as? [AXUIElement] {
        for win in windows {
            if !roots.contains(where: { CFEqual($0, win) }) {
                roots.append(win)
            }
        }
    }
    if let extrasMenuBar = axCopyValue(appElement, kAXExtrasMenuBarAttribute as String),
       CFGetTypeID(extrasMenuBar) == AXUIElementGetTypeID()
    {
        roots.append(extrasMenuBar as! AXUIElement)
    }
    if let menuBar = axCopyValue(appElement, kAXMenuBarAttribute as String),
       CFGetTypeID(menuBar) == AXUIElementGetTypeID()
    {
        roots.append(menuBar as! AXUIElement)
    }
    if roots.isEmpty {
        roots = [appElement]
    }

    var visited: [AXUIElement] = []
    var hits: [AXElementHit] = []
    var scanned = 0

    func visit(_ element: AXUIElement, depth: Int) {
        guard depth <= maxDepth, scanned < maxNodes else { return }
        if visited.contains(where: { CFEqual($0, element) }) { return }
        visited.append(element)
        scanned += 1

        let role = axString(element, kAXRoleAttribute as String) ?? "AXUnknown"
        let subrole = axString(element, kAXSubroleAttribute as String)
        let title = axString(element, kAXTitleAttribute as String)
        let desc = axString(element, kAXDescriptionAttribute as String)
        let ident = axString(element, kAXIdentifierAttribute as String)
        let value = axString(element, kAXValueAttribute as String)
        let enabled = axBool(element, kAXEnabledAttribute as String)
        let actions = axActions(element)
        let rect = axBounds(element)

        let isInteractive = interactiveRoles.contains(role)
            || (subrole == "AXSwitch")
            || actions.contains(kAXPressAction as String)

        if includeAllRoles || isInteractive {
            let dto = AXNodeDTO(
                index: hits.count,
                depth: depth,
                role: role,
                subrole: subrole,
                title: title,
                description: desc,
                identifier: ident,
                value: value,
                enabled: enabled,
                actions: actions,
                bounds: rect.map {
                    RectDTO(
                        x: $0.origin.x.rounded(),
                        y: $0.origin.y.rounded(),
                        w: $0.size.width.rounded(),
                        h: $0.size.height.rounded()
                    )
                },
                centerX: rect.map { ($0.midX * 10).rounded() / 10 },
                centerY: rect.map { ($0.midY * 10).rounded() / 10 }
            )
            hits.append(AXElementHit(element: element, dto: dto))
        }

        for child in axChildren(element) {
            visit(child, depth: depth + 1)
        }
    }

    for root in roots {
        visit(root, depth: 0)
    }
    return hits
}

// MARK: - CoreGraphics Input Primitives

func postMouseClick(x: Double, y: Double, rightButton: Bool = false, doubleClick: Bool = false) {
    requireAccessibilityTrust()
    let point = CGPoint(x: x, y: y)
    let source = CGEventSource(stateID: .hidSystemState)

    if let move = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left) {
        move.post(tap: .cghidEventTap)
    }
    usleep(20_000)

    let downType: CGEventType = rightButton ? .rightMouseDown : .leftMouseDown
    let upType: CGEventType = rightButton ? .rightMouseUp : .leftMouseUp
    let button: CGMouseButton = rightButton ? .right : .left
    let taps = doubleClick ? 2 : 1

    for tap in 1...taps {
        guard let down = CGEvent(mouseEventSource: source, mouseType: downType, mouseCursorPosition: point, mouseButton: button),
              let up = CGEvent(mouseEventSource: source, mouseType: upType, mouseCursorPosition: point, mouseButton: button)
        else {
            fail("Could not construct CGEvent mouse click.")
        }
        down.setIntegerValueField(.mouseEventClickState, value: Int64(tap))
        up.setIntegerValueField(.mouseEventClickState, value: Int64(tap))
        down.post(tap: .cghidEventTap)
        usleep(25_000)
        up.post(tap: .cghidEventTap)
        if tap < taps {
            usleep(45_000)
        }
    }
}

let virtualKeyCodes: [String: CGKeyCode] = [
    "a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9,
    "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17,
    "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26,
    "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35,
    "return": 36, "enter": 36, "l": 37, "j": 38, "'": 39, "k": 40, ";": 41, "\\": 42,
    ",": 43, "comma": 43, "/": 44, "slash": 44, "n": 45, "m": 46, ".": 47, "period": 47,
    "tab": 48, "space": 49, "`": 50, "delete": 51, "backspace": 51, "escape": 53, "esc": 53,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100,
    "f9": 101, "f10": 109, "f11": 103, "f12": 111,
    "left": 123, "right": 124, "down": 125, "up": 126,
    "home": 115, "end": 119, "pageup": 116, "pagedown": 121
]

func postKeyCombo(_ combo: String) {
    requireAccessibilityTrust()
    let rawParts = combo.split(separator: "+", omittingEmptySubsequences: false).map {
        $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }
    guard !rawParts.isEmpty else { fail("Key combo cannot be empty.") }

    var flags: CGEventFlags = []
    var keyToken: String?
    for part in rawParts {
        switch part {
        case "cmd", "command", "meta": flags.insert(.maskCommand)
        case "shift": flags.insert(.maskShift)
        case "opt", "option", "alt": flags.insert(.maskAlternate)
        case "ctrl", "control": flags.insert(.maskControl)
        case "fn": flags.insert(.maskSecondaryFn)
        case "": keyToken = "+"
        default: keyToken = part
        }
    }

    guard let token = keyToken, let keyCode = virtualKeyCodes[token] else {
        fail("Unsupported key token in '\(combo)'.")
    }

    let source = CGEventSource(stateID: .hidSystemState)
    guard let down = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: true),
          let up = CGEvent(keyboardEventSource: source, virtualKey: keyCode, keyDown: false)
    else {
        fail("Could not construct CGEvent key press.")
    }
    down.flags = flags
    up.flags = flags
    down.post(tap: .cghidEventTap)
    usleep(30_000)
    up.post(tap: .cghidEventTap)
}

// MARK: - Subcommands

func runWindows(_ args: [String]) {
    var appFilter: String?
    var asJSON = false
    var i = 0
    while i < args.count {
        switch args[i] {
        case "--app":
            i += 1
            guard i < args.count else { fail("Missing value after --app") }
            appFilter = args[i]
        case "--json":
            asJSON = true
        default:
            fail("Unknown option for windows: \(args[i])")
        }
        i += 1
    }

    let windows = listOnScreenWindows(appFilter: appFilter)
    if asJSON {
        emitJSON(windows)
        return
    }
    if windows.isEmpty {
        print("No matching on-screen windows.")
        return
    }
    for win in windows {
        let titleText = win.title.isEmpty ? "(untitled)" : win.title
        print(String(
            format: "id=%-6u pid=%-6d layer=%-3d [%.0f, %.0f, %.0fx%.0f] %@ — %@",
            win.id, win.pid, win.layer,
            win.bounds.x, win.bounds.y, win.bounds.w, win.bounds.h,
            win.owner, titleText
        ))
    }
}

func runTree(_ args: [String]) {
    var appName: String?
    var includeAll = false
    var maxDepth = 14
    var asJSON = false
    var i = 0
    while i < args.count {
        switch args[i] {
        case "--app":
            i += 1
            guard i < args.count else { fail("Missing value after --app") }
            appName = args[i]
        case "--all":
            includeAll = true
        case "--max-depth":
            i += 1
            guard i < args.count, let parsed = Int(args[i]), parsed > 0 else {
                fail("Invalid --max-depth value")
            }
            maxDepth = min(30, parsed)
        case "--json":
            asJSON = true
        default:
            fail("Unknown option for tree: \(args[i])")
        }
        i += 1
    }

    guard let appName else { fail("tree requires --app <name>") }
    requireAccessibilityTrust()
    guard let app = findRunningApp(named: appName) else {
        fail("No running application matching '\(appName)'.")
    }

    let hits = collectAXElements(app: app, includeAllRoles: includeAll, maxDepth: maxDepth)
    let dtos = hits.map(\.dto)
    if asJSON {
        emitJSON(dtos)
        return
    }
    if dtos.isEmpty {
        print("No interactive AX elements found for \(app.localizedName ?? appName).")
        return
    }
    for item in dtos {
        let boundsStr: String
        if let b = item.bounds, let cx = item.centerX, let cy = item.centerY {
            boundsStr = String(format: "[%.0f,%.0f %.0fx%.0f center=(%.1f,%.1f)]", b.x, b.y, b.w, b.h, cx, cy)
        } else {
            boundsStr = "[no-bounds]"
        }
        let label = item.bestLabel.isEmpty ? "(unlabeled)" : item.bestLabel
        let sub = item.subrole.map { "/\($0)" } ?? ""
        print(String(format: "#%-3d %-22@ %-34@ %@", item.index, "\(item.role)\(sub)" as NSString, "\"\(label)\"" as NSString, boundsStr))
    }
}

func runClickLabel(_ args: [String]) {
    var appName: String?
    var labelParts: [String] = []
    var matchIndex = 0
    var exact = false
    var forceMouse = false
    var asJSON = false
    var i = 0
    while i < args.count {
        switch args[i] {
        case "--app":
            i += 1
            guard i < args.count else { fail("Missing value after --app") }
            appName = args[i]
        case "--index":
            i += 1
            guard i < args.count, let parsed = Int(args[i]), parsed >= 0 else {
                fail("Invalid --index value")
            }
            matchIndex = parsed
        case "--exact":
            exact = true
        case "--force-mouse":
            forceMouse = true
        case "--json":
            asJSON = true
        default:
            labelParts.append(args[i])
        }
        i += 1
    }

    guard let appName else { fail("click-label requires --app <name> <label>") }
    let query = labelParts.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    guard !query.isEmpty else { fail("click-label requires a non-empty <label>") }

    requireAccessibilityTrust()
    guard let app = findRunningApp(named: appName) else {
        fail("No running application matching '\(appName)'.")
    }

    app.activate(options: [.activateAllWindows])
    usleep(80_000)

    let hits = collectAXElements(app: app, includeAllRoles: false)
    let needle = query.lowercased()

    func matchesExact(_ dto: AXNodeDTO) -> Bool {
        for field in [dto.title, dto.description, dto.identifier] {
            if field?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() == needle {
                return true
            }
        }
        return false
    }

    func matchesSubstring(_ dto: AXNodeDTO) -> Bool {
        for field in [dto.title, dto.description, dto.identifier, dto.value] {
            if field?.lowercased().contains(needle) == true {
                return true
            }
        }
        return false
    }

    var candidates = hits.filter { matchesExact($0.dto) }
    if candidates.isEmpty && !exact {
        candidates = hits.filter { matchesSubstring($0.dto) }
    }
    guard matchIndex < candidates.count else {
        fail("No interactive element matching '\(query)' in '\(app.localizedName ?? appName)' (found \(candidates.count)).")
    }

    let chosen = candidates[matchIndex]
    var methodUsed = ""

    if !forceMouse && chosen.dto.actions.contains(kAXPressAction as String) {
        let status = AXUIElementPerformAction(chosen.element, kAXPressAction as CFString)
        if status == .success {
            methodUsed = "AXPress"
        }
    }

    if methodUsed.isEmpty {
        guard let cx = chosen.dto.centerX, let cy = chosen.dto.centerY else {
            fail("Matched '\(chosen.dto.bestLabel)' (\(chosen.dto.role)), but AXPress failed and element has no screen bounds.")
        }
        postMouseClick(x: cx, y: cy)
        methodUsed = "CGEventClick"
    }

    let result = ClickLabelResultDTO(
        ok: true,
        app: app.localizedName ?? appName,
        query: query,
        method: methodUsed,
        matched: chosen.dto
    )
    if asJSON {
        emitJSON(result)
    } else {
        print("Clicked \"\(chosen.dto.bestLabel)\" (\(chosen.dto.role)) via \(methodUsed)")
    }
}

func runClick(_ args: [String], rightButton: Bool) {
    var coords: [Double] = []
    var doubleClick = false
    for arg in args {
        if arg == "--double" {
            doubleClick = true
        } else if let n = Double(arg) {
            coords.append(n)
        } else {
            fail("Invalid argument: \(arg)")
        }
    }
    guard coords.count == 2 else {
        fail("Usage: \(rightButton ? "rclick" : "click") <x> <y>\(rightButton ? "" : " [--double]")")
    }
    postMouseClick(x: coords[0], y: coords[1], rightButton: rightButton, doubleClick: doubleClick && !rightButton)
    print("Posted \(rightButton ? "right-click" : (doubleClick ? "double-click" : "click")) at (\(coords[0]), \(coords[1]))")
}

func runKey(_ args: [String]) {
    guard let combo = args.first, args.count == 1 else {
        fail("Usage: key <combo> (e.g. cmd+shift+v, opt+space, escape)")
    }
    postKeyCombo(combo)
    print("Posted key combo: \(combo)")
}

func runScreenshot(_ args: [String]) {
    var outputPath: String?
    var windowId: UInt32?
    var appName: String?
    var rectArg: String?
    var i = 0
    while i < args.count {
        switch args[i] {
        case "--window-id":
            i += 1
            guard i < args.count, let parsed = UInt32(args[i]) else { fail("Invalid --window-id") }
            windowId = parsed
        case "--app":
            i += 1
            guard i < args.count else { fail("Missing value after --app") }
            appName = args[i]
        case "--rect":
            i += 1
            guard i < args.count else { fail("Missing value after --rect") }
            rectArg = args[i]
        default:
            if outputPath == nil {
                outputPath = args[i]
            } else {
                fail("Unexpected argument for screenshot: \(args[i])")
            }
        }
        i += 1
    }

    guard let outputPath else {
        fail("Usage: screenshot <output-path> [--window-id <id> | --app <name> | --rect <x,y,w,h>]")
    }

    var captureArgs = ["-x"]
    if let appName, windowId == nil {
        let windows = listOnScreenWindows(appFilter: appName)
            .filter { $0.layer == 0 && $0.bounds.w >= 40 && $0.bounds.h >= 40 }
        guard let target = windows.max(by: { ($0.bounds.w * $0.bounds.h) < ($1.bounds.w * $1.bounds.h) }) else {
            fail("No capturable on-screen window found for app '\(appName)'.")
        }
        windowId = target.id
    }

    if let windowId {
        captureArgs.append(contentsOf: ["-l", String(windowId)])
    } else if let rectArg {
        captureArgs.append(contentsOf: ["-R", rectArg])
    }
    captureArgs.append(outputPath)

    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
    process.arguments = captureArgs
    let stderrPipe = Pipe()
    process.standardError = stderrPipe
    do {
        try process.run()
        process.waitUntilExit()
    } catch {
        fail("Failed to launch /usr/sbin/screencapture: \(error.localizedDescription)")
    }

    let stderrData = stderrPipe.fileHandleForReading.readDataToEndOfFile()
    let stderrText = String(data: stderrData, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if process.terminationStatus != 0 {
        fail("screencapture exited \(process.terminationStatus): \(stderrText.isEmpty ? "check Screen Recording permission for this terminal" : stderrText)")
    }

    guard let attrs = try? FileManager.default.attributesOfItem(atPath: outputPath),
          let size = attrs[.size] as? NSNumber, size.intValue > 0
    else {
        fail("screencapture completed but did not write a non-empty file at \(outputPath). Check Screen Recording permission.")
    }
    print("Saved screenshot (\(size.intValue) bytes) to \(outputPath)")
}

func printUsage() {
    print("""
    mac-ui-ctl — Native macOS AXUIElement + CoreGraphics dev automation CLI

    Commands:
      windows [--app <name>] [--json]
      tree --app <name> [--all] [--max-depth <n>] [--json]
      click-label --app <name> <label> [--index <n>] [--exact] [--force-mouse] [--json]
      click <x> <y> [--double]
      rclick <x> <y>
      key <combo>
      screenshot <output-path> [--window-id <id> | --app <name> | --rect <x,y,w,h>]
      help
    """)
}

// MARK: - Main

let cliArgs = Array(CommandLine.arguments.dropFirst())
guard let subcommand = cliArgs.first else {
    printUsage()
    exit(0)
}
let rest = Array(cliArgs.dropFirst())

switch subcommand {
case "windows":
    runWindows(rest)
case "tree":
    runTree(rest)
case "click-label":
    runClickLabel(rest)
case "click":
    runClick(rest, rightButton: false)
case "rclick":
    runClick(rest, rightButton: true)
case "key":
    runKey(rest)
case "screenshot":
    runScreenshot(rest)
case "help", "-h", "--help":
    printUsage()
default:
    fail("Unknown subcommand '\(subcommand)'. Run 'help' for usage.")
}
