import Darwin
import Foundation

/// Pure peer lookup so tests can lock single-instance policy without launching AppKit UI.
public enum SingleInstanceGuard {
    public static let bundleID = "app.malexos.desktop"

    public static func peer(
        running: [(pid: pid_t, bundleID: String?, name: String?, terminated: Bool)],
        selfPID: pid_t
    ) -> pid_t? {
        running.first {
            !$0.terminated
            && $0.pid != selfPID
            && ($0.bundleID == bundleID || ($0.bundleID == nil && $0.name == "MalexOS"))
        }?.pid
    }
}

/// Exclusive `flock` held for the process lifetime. Tests pass a temp `URL`.
public final class SingleInstanceLock {
    public enum AcquireResult {
        case acquired(SingleInstanceLock)
        case alreadyRunning(ownerPID: pid_t)
    }

    public static var defaultURL: URL {
        FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/MalexOS", isDirectory: true)
            .appendingPathComponent("instance.lock")
    }

    public let url: URL
    public let ownerPID: pid_t

    private var fd: Int32
    private var released = false
    private let stateLock = NSLock()

    private init(url: URL, fd: Int32, ownerPID: pid_t) {
        self.url = url
        self.fd = fd
        self.ownerPID = ownerPID
    }

    deinit {
        release()
    }

    /// Take `LOCK_EX | LOCK_NB` on `url`. The returned lock keeps `fd` open until `release()`.
    public static func acquire(
        at url: URL = SingleInstanceLock.defaultURL,
        selfPID: pid_t = ProcessInfo.processInfo.processIdentifier,
        running: [(pid: pid_t, bundleID: String?, name: String?, terminated: Bool)] = []
    ) -> AcquireResult {
        let directory = url.deletingLastPathComponent()
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)

        let fd = open(url.path, O_CREAT | O_RDWR, 0o600)
        guard fd >= 0 else {
            return .alreadyRunning(ownerPID: resolvedOwnerPID(at: url, selfPID: selfPID, running: running))
        }

        if flock(fd, LOCK_EX | LOCK_NB) != 0 {
            close(fd)
            return .alreadyRunning(ownerPID: resolvedOwnerPID(at: url, selfPID: selfPID, running: running))
        }

        _ = fchmod(fd, 0o600)
        _ = ftruncate(fd, 0)
        _ = lseek(fd, 0, SEEK_SET)
        let payload = Array("\(selfPID)\n".utf8)
        payload.withUnsafeBytes { buffer in
            guard let base = buffer.baseAddress else { return }
            _ = write(fd, base, buffer.count)
        }
        _ = fsync(fd)

        return .acquired(SingleInstanceLock(url: url, fd: fd, ownerPID: selfPID))
    }

    public func release() {
        stateLock.lock()
        defer { stateLock.unlock() }
        guard !released else { return }
        released = true
        if fd >= 0 {
            _ = flock(fd, LOCK_UN)
            close(fd)
            fd = -1
        }
    }

    /// File PID when valid and alive; otherwise `SingleInstanceGuard.peer`.
    /// A live file PID is returned even when it equals `selfPID` so a same-process
    /// re-acquire reports the holder written by the first `acquire(at:)`.
    static func resolvedOwnerPID(
        at url: URL,
        selfPID: pid_t,
        running: [(pid: pid_t, bundleID: String?, name: String?, terminated: Bool)]
    ) -> pid_t {
        if let filePID = readOwnerPID(at: url), isProcessAlive(filePID) {
            // Return a live file PID even when it equals selfPID so a same-process
            // re-acquire reports the holder written by the first acquire(at:).
            return filePID
        }
        if let peer = SingleInstanceGuard.peer(running: running, selfPID: selfPID) {
            return peer
        }
        return readOwnerPID(at: url) ?? 0
    }

    static func readOwnerPID(at url: URL) -> pid_t? {
        guard let data = try? Data(contentsOf: url),
              let text = String(data: data, encoding: .utf8) else {
            return nil
        }
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let value = Int32(trimmed), value > 0 else { return nil }
        return pid_t(value)
    }

    static func isProcessAlive(_ pid: pid_t) -> Bool {
        guard pid > 0 else { return false }
        if kill(pid, 0) == 0 { return true }
        return errno == EPERM
    }
}
