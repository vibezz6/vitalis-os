import Darwin
import Foundation

/// Zero-subprocess terminal & CLI project attribution using public Darwin syscalls
/// (`sysctl(KERN_PROC_ALL)` + `proc_pidinfo(PROC_PIDVNODEPATHINFO)`).
/// Runs strictly on terminal focus or window-title changes (cached 15s) and returns ONLY
/// a sanitized project/repo basename — raw filesystem paths never leave the Mac.
public enum TerminalProjectDetector {
    private static let terminalBundles: Set<String> = [
        "com.apple.terminal",
        "com.googlecode.iterm2",
        "dev.warp.warp-stable",
        "com.mitchellh.ghostty",
        "com.github.wez.wezterm",
        "org.alacritty",
        "net.kovidgoyal.kitty",
        "co.zeit.hyper"
    ]

    private static let terminalNames: Set<String> = [
        "terminal", "iterm2", "iterm", "warp", "ghostty", "wezterm", "alacritty", "kitty", "hyper"
    ]

    private static let cacheLock = NSLock()
    private static var cachedPID: pid_t = 0
    private static var cachedTitle: String?
    private static var cachedResult: String?
    private static var cacheUpdatedAt: Date?
    private static let cacheTTL: TimeInterval = 15.0

    public static func isTerminalApp(bundleId: String?, appName: String) -> Bool {
        if let bundle = bundleId?.lowercased(), terminalBundles.contains(bundle) {
            return true
        }
        return terminalNames.contains(appName.lowercased())
    }

    public static func invalidateCache() {
        cacheLock.lock()
        cachedPID = 0
        cachedTitle = nil
        cachedResult = nil
        cacheUpdatedAt = nil
        cacheLock.unlock()
    }

    /// Resolves a sanitized project label for a focused terminal app using Darwin child-process CWD lookup.
    public static func detectProject(pid: pid_t, windowTitle: String?) -> String? {
        guard pid > 0 else { return nil }
        let normalizedTitle = windowTitle?.trimmingCharacters(in: .whitespacesAndNewlines)

        cacheLock.lock()
        if cachedPID == pid,
           cachedTitle == normalizedTitle,
           let updatedAt = cacheUpdatedAt,
           Date().timeIntervalSince(updatedAt) <= cacheTTL
        {
            let hit = cachedResult
            cacheLock.unlock()
            return hit
        }
        cacheLock.unlock()

        let resolved = detectProjectUncached(rootPID: pid)

        cacheLock.lock()
        cachedPID = pid
        cachedTitle = normalizedTitle
        cachedResult = resolved
        cacheUpdatedAt = Date()
        cacheLock.unlock()
        return resolved
    }

    private static func detectProjectUncached(rootPID: pid_t) -> String? {
        let descendants = descendantPIDs(of: rootPID, maxDepth: 4)
        // Prefer deepest foreground child (e.g., claude, codex, swift, node, zsh) over the terminal container itself.
        for candidate in descendants.reversed() {
            guard let cwd = currentWorkingDirectory(of: candidate) else { continue }
            if let name = discoverProjectName(startingAt: cwd) {
                return NativeDocumentReader.sanitizeProjectLabel(name)
            }
        }
        return nil
    }

    /// Walks upward (max 8 directories) looking for `.malexos-project`, `.wakatime-project`,
    /// `.git` (directory or worktree file), `Package.swift`, `package.json`, or `.obsidian`.
    public static func discoverProjectName(startingAt rawPath: String) -> String? {
        let fm = FileManager.default
        var isDir: ObjCBool = false
        guard fm.fileExists(atPath: rawPath, isDirectory: &isDir) else {
            return nil
        }
        var current = URL(fileURLWithPath: rawPath)
        if !isDir.boolValue {
            current = current.deletingLastPathComponent()
        }
        current = current.standardizedFileURL

        let homePath = NSHomeDirectory()
        for _ in 0..<8 {
            let path = current.path
            if path.isEmpty || path == "/" || path == homePath || path == "/Users" || path == "/tmp" || path == "/private/tmp" {
                break
            }

            // 1. Explicit project marker files (`.malexos-project` / `.wakatime-project`)
            for marker in [".malexos-project", ".wakatime-project"] {
                let markerURL = current.appendingPathComponent(marker)
                if fm.fileExists(atPath: markerURL.path),
                   let raw = try? String(contentsOf: markerURL, encoding: .utf8)
                {
                    let firstLine = raw.split(whereSeparator: \.isNewline).first.map(String.init)?
                        .trimmingCharacters(in: .whitespacesAndNewlines)
                    if let firstLine, !firstLine.isEmpty {
                        return NativeDocumentReader.sanitizeProjectLabel(firstLine)
                    }
                }
            }

            // 2. Git repo or worktree (`.git` dir OR `.git` file)
            let gitURL = current.appendingPathComponent(".git")
            if fm.fileExists(atPath: gitURL.path) {
                return NativeDocumentReader.sanitizeProjectLabel(current.lastPathComponent)
            }

            // 3. Obsidian vault or package manifest
            for marker in [".obsidian", "Package.swift", "package.json", "Cargo.toml", "pyproject.toml", "go.mod"] {
                if fm.fileExists(atPath: current.appendingPathComponent(marker).path) {
                    return NativeDocumentReader.sanitizeProjectLabel(current.lastPathComponent)
                }
            }

            let parent = current.deletingLastPathComponent()
            if parent.path == current.path { break }
            current = parent
        }
        return nil
    }

    /// Reads a same-UID process's current working directory via Darwin `proc_pidinfo(PROC_PIDVNODEPATHINFO)`.
    public static func currentWorkingDirectory(of pid: pid_t) -> String? {
        guard pid > 0 else { return nil }
        var info = proc_vnodepathinfo()
        let size = Int32(MemoryLayout<proc_vnodepathinfo>.stride)
        let bytesRead = withUnsafeMutablePointer(to: &info) { ptr -> Int32 in
            proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, ptr, size)
        }
        guard bytesRead == size else { return nil }
        let path = withUnsafePointer(to: &info.pvi_cdir.vip_path) { tuplePtr -> String in
            tuplePtr.withMemoryRebound(to: CChar.self, capacity: Int(MAXPATHLEN)) { cStr in
                String(cString: cStr)
            }
        }
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    /// Lists descendant PIDs of `rootPID` via a single `sysctl(KERN_PROC_ALL)` call (no subprocesses).
    private static func descendantPIDs(of rootPID: pid_t, maxDepth: Int) -> [pid_t] {
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_ALL, 0]
        var byteCount: Int = 0
        guard sysctl(&mib, UInt32(mib.count), nil, &byteCount, nil, 0) == 0, byteCount > 0 else {
            return []
        }

        let stride = MemoryLayout<kinfo_proc>.stride
        let capacity = (byteCount / stride) + 16
        var procs = [kinfo_proc](repeating: kinfo_proc(), count: capacity)
        var actualSize = capacity * stride
        let rc = procs.withUnsafeMutableBytes { rawBuf -> Int32 in
            sysctl(&mib, UInt32(mib.count), rawBuf.baseAddress, &actualSize, nil, 0)
        }
        guard rc == 0, actualSize > 0 else { return [] }

        let count = min(capacity, actualSize / stride)
        var childrenByParent: [pid_t: [pid_t]] = [:]
        childrenByParent.reserveCapacity(count)
        for i in 0..<count {
            let pid = procs[i].kp_proc.p_pid
            let ppid = procs[i].kp_eproc.e_ppid
            guard pid > 0, ppid > 0 else { continue }
            childrenByParent[ppid, default: []].append(pid)
        }

        var ordered: [pid_t] = []
        var frontier: [(pid: pid_t, depth: Int)] = [(rootPID, 0)]
        var visited = Set<pid_t>([rootPID])
        while !frontier.isEmpty {
            let (curr, depth) = frontier.removeFirst()
            guard depth < maxDepth else { continue }
            for child in childrenByParent[curr] ?? [] {
                guard !visited.contains(child) else { continue }
                visited.insert(child)
                ordered.append(child)
                frontier.append((child, depth + 1))
            }
        }
        return ordered
    }
}
