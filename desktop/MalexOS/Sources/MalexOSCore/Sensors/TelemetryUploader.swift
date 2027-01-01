import Foundation

public final class TelemetryUploader: @unchecked Sendable {
    public static let batchLimit = 100

    private let api: DesktopAPIClienting
    private let queue: TelemetryQueueStore
    private let deviceIdProvider: @Sendable () -> String
    private let stateQueue = DispatchQueue(label: "com.malexos.telemetry-uploader")
    private var isFlushing = false
    private var flushQueued = false
    private var consecutiveFailures = 0
    private var nextAttemptAt: Date = .distantPast
    private var storedLastUploadedAt: Date?
    private var storedLastUploadError: String?
    public var onUploaded: ((Int) -> Void)?

    public var pendingCount: Int {
        queue.count()
    }

    public var lastUploadedAt: Date? {
        stateQueue.sync { storedLastUploadedAt }
    }

    public var lastUploadError: String? {
        stateQueue.sync { storedLastUploadError }
    }

    public init(
        api: DesktopAPIClienting,
        queue: TelemetryQueueStore,
        deviceIdProvider: @escaping @Sendable () -> String
    ) {
        self.api = api
        self.queue = queue
        self.deviceIdProvider = deviceIdProvider
    }

    public func flush(force: Bool = false) async {
        let shouldStart: Bool = stateQueue.sync {
            if isFlushing {
                if force { flushQueued = true }
                return false
            }
            if !force && Date() < nextAttemptAt { return false }
            isFlushing = true
            return true
        }
        guard shouldStart else { return }

        defer {
            let shouldTrail: Bool = stateQueue.sync {
                isFlushing = false
                let queued = flushQueued
                flushQueued = false
                return queued
            }
            if shouldTrail {
                Task { await self.flush(force: true) }
            }
        }

        while true {
            let batch = queue.peek(limit: Self.batchLimit)
            if batch.isEmpty { return }

            guard let deviceId = sanitizedDeviceId(deviceIdProvider()) else {
                return
            }
            let request = TelemetryRequest(
                deviceId: deviceId,
                sentAt: ActivityBlockAggregator.isoString(Date()),
                blocks: batch
            )

            do {
                let response = try await api.postTelemetry(request)
                guard response.ok else {
                    registerFailure(message: "Telemetry upload was rejected.")
                    return
                }
                queue.removeUploaded(batch)
                registerSuccess()
                if response.upserted > 0 {
                    onUploaded?(response.upserted)
                }
            } catch {
                registerFailure(message: error.localizedDescription)
                return
            }
        }
    }

    private func sanitizedDeviceId(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        return UUID(uuidString: trimmed) == nil ? nil : trimmed
    }

    private func registerSuccess() {
        stateQueue.sync {
            consecutiveFailures = 0
            nextAttemptAt = .distantPast
            storedLastUploadedAt = Date()
            storedLastUploadError = nil
        }
    }

    private func registerFailure(message: String) {
        stateQueue.sync {
            consecutiveFailures += 1
            let exponent = min(consecutiveFailures, 6)
            let delay = min(60.0, pow(2.0, Double(exponent - 1)))
            nextAttemptAt = Date().addingTimeInterval(delay)
            storedLastUploadError = message
        }
    }
}
