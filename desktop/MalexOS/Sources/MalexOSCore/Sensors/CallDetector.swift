import AppKit
import CoreAudio
import CoreMediaIO
import Foundation
import IOKit.pwr_mgt

public struct MediaAndCallSnapshot: Equatable, Sendable {
    public let isCallActive: Bool
    public let isMicInputActive: Bool
    public let isCameraActive: Bool
    public let isAudioOutputActive: Bool
    public let hasDisplaySleepAssertion: Bool
    public let meetingLatchActive: Bool
    public let activeCallBundleID: String?
    public let activeOutputBundleIDs: [String]
    public let isPassiveMediaLikely: Bool

    public init(
        isCallActive: Bool,
        isMicInputActive: Bool,
        isCameraActive: Bool,
        isAudioOutputActive: Bool,
        hasDisplaySleepAssertion: Bool,
        meetingLatchActive: Bool,
        activeCallBundleID: String? = nil,
        activeOutputBundleIDs: [String] = [],
        isPassiveMediaLikely: Bool? = nil
    ) {
        self.isCallActive = isCallActive
        self.isMicInputActive = isMicInputActive
        self.isCameraActive = isCameraActive
        self.isAudioOutputActive = isAudioOutputActive
        self.hasDisplaySleepAssertion = hasDisplaySleepAssertion
        self.meetingLatchActive = meetingLatchActive
        self.activeCallBundleID = activeCallBundleID
        self.activeOutputBundleIDs = activeOutputBundleIDs
        self.isPassiveMediaLikely = isPassiveMediaLikely ?? (!isCallActive && (isAudioOutputActive || hasDisplaySleepAssertion))
    }

    public static let idle = MediaAndCallSnapshot(
        isCallActive: false,
        isMicInputActive: false,
        isCameraActive: false,
        isAudioOutputActive: false,
        hasDisplaySleepAssertion: false,
        meetingLatchActive: false
    )
}

/// Clean-room daemon blocklist and virtual-driver reliability guards (zero TCC).
public enum CallDetectorGuards {
    public static let ignoredAudioDaemonTokens: [String] = [
        "com.apple.corespeech",
        "corespeechd",
        "com.apple.siri",
        "siri",
        "assistantd",
        "com.apple.speech.",
        "historicalaudiod",
        "arkaudiod",
        "com.apple.soundanalysis",
        "com.apple.avconferenced.system",
        "audiomxd"
    ]

    /// Processes excluded from call anchoring so Safari podcasts/videos never mimic calls.
    public static let nonCallAnchorBundleTokens: [String] = [
        "com.apple.webkit.gpu",
        "com.apple.webkit.networking",
        "com.apple.music",
        "com.spotify.client",
        "com.apple.tv",
        "com.apple.podcasts"
    ]

    public static let knownCallAppBundleTokens: [String] = [
        "us.zoom.xos",
        "com.microsoft.teams",
        "com.tinyspeck.slackmacgap",
        "com.apple.facetime",
        "com.hnc.discord",
        "com.discord",
        "com.cisco.webex",
        "org.whispersystems.signal-desktop",
        "net.whatsapp.whatsapp",
        "ru.keepcoder.telegram",
        "com.tdesktop.telegram",
        "com.loom.desktop",
        "com.google.chrome",
        "com.apple.safari",
        "company.thebrowser.browser",
        "com.brave.browser",
        "org.mozilla.firefox",
        "app.zen-browser.zen"
    ]

    public static let virtualAudioDriverTokens: [String] = [
        "krisp",
        "blackhole",
        "loopback",
        "soundflower",
        "vb-cable",
        "vbcable",
        "zoomaudiodevice",
        "microsoft teams audio"
    ]

    public static let virtualDriverStuckThresholdSec: TimeInterval = 4 * 3600

    public static func isIgnoredSystemDaemon(bundleID: String?) -> Bool {
        guard let raw = bundleID?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !raw.isEmpty else {
            return false
        }
        return ignoredAudioDaemonTokens.contains { raw.contains($0) }
    }

    public static func canAnchorCall(bundleID: String?) -> Bool {
        guard let raw = bundleID?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !raw.isEmpty else {
            return false
        }
        if isIgnoredSystemDaemon(bundleID: raw) { return false }
        if nonCallAnchorBundleTokens.contains(where: { raw.contains($0) }) { return false }
        return true
    }

    public static func isLikelyCallApp(bundleID: String?) -> Bool {
        guard let raw = bundleID?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !raw.isEmpty else {
            return false
        }
        return knownCallAppBundleTokens.contains { raw.contains($0) }
    }

    public static func isVirtualAudioDriver(name: String?) -> Bool {
        guard let raw = name?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(), !raw.isEmpty else {
            return false
        }
        return virtualAudioDriverTokens.contains { raw.contains($0) }
    }
}

/// Pure, deterministic meeting latch: prevents muted calls from dropping `active_call`.
/// Arms after 45s verified call mic/cam use, holds 8 min base + 12 min while anchored call app stays running,
/// capped at 90 min per latched call and 3 hours/day.
public struct MeetingLatch: Equatable, Sendable {
    public static let armDurationSec: TimeInterval = 45
    public static let baseHoldSec: TimeInterval = 8 * 60
    public static let anchoredExtraHoldSec: TimeInterval = 12 * 60
    public static let maxCallLatchSec: TimeInterval = 90 * 60
    public static let maxDailyLatchSec: TimeInterval = 3 * 3600

    private var activeEvidenceStartAt: Date?
    private var latchArmed = false
    private var latchStartedAt: Date?
    private var lastLiveEvidenceAt: Date?
    private var anchoredBundleID: String?
    private var dailyDayKey: String = ""
    private var dailyLatchedSec: TimeInterval = 0
    private var lastEvaluatedAt: Date?

    public init() {}

    public var isLatched: Bool { latchArmed }
    public var currentAnchorBundleID: String? { anchoredBundleID }

    public mutating func evaluate(
        now: Date,
        hasLiveCallEvidence: Bool,
        liveAnchorBundleID: String?,
        runningBundleIDs: Set<String>
    ) -> Bool {
        let dayKey = Self.dayKey(for: now)
        if dayKey != dailyDayKey {
            dailyDayKey = dayKey
            dailyLatchedSec = 0
        }

        let dt: TimeInterval = {
            guard let prev = lastEvaluatedAt else { return 0 }
            let delta = now.timeIntervalSince(prev)
            return delta > 0 && delta < 300 ? delta : 0
        }()
        lastEvaluatedAt = now

        if hasLiveCallEvidence {
            lastLiveEvidenceAt = now
            if let anchor = liveAnchorBundleID, CallDetectorGuards.canAnchorCall(bundleID: anchor) {
                anchoredBundleID = anchor
            }
            if activeEvidenceStartAt == nil {
                activeEvidenceStartAt = now
            }
            if let start = activeEvidenceStartAt,
               now.timeIntervalSince(start) >= Self.armDurationSec
            {
                if !latchArmed {
                    latchArmed = true
                    latchStartedAt = now
                }
            }
            return true
        }

        // No live mic/camera evidence right now — check whether latch holds.
        activeEvidenceStartAt = nil
        guard latchArmed, let lastLive = lastLiveEvidenceAt else {
            resetLatch()
            return false
        }

        if dailyLatchedSec >= Self.maxDailyLatchSec {
            resetLatch()
            return false
        }

        if let latchStart = latchStartedAt,
           now.timeIntervalSince(latchStart) >= Self.maxCallLatchSec
        {
            resetLatch()
            return false
        }

        let anchorStillRunning: Bool = {
            guard let anchor = anchoredBundleID?.lowercased() else { return false }
            return runningBundleIDs.contains { $0.lowercased() == anchor }
        }()
        let holdLimit = Self.baseHoldSec + (anchorStillRunning ? Self.anchoredExtraHoldSec : 0)
        if now.timeIntervalSince(lastLive) <= holdLimit {
            dailyLatchedSec += dt
            return true
        }

        resetLatch()
        return false
    }

    public mutating func resetLatch() {
        latchArmed = false
        latchStartedAt = nil
        lastLiveEvidenceAt = nil
        anchoredBundleID = nil
        activeEvidenceStartAt = nil
    }

    private static func dayKey(for date: Date) -> String {
        let comps = Calendar.current.dateComponents([.year, .month, .day], from: date)
        return "\(comps.year ?? 0)-\(comps.month ?? 0)-\(comps.day ?? 0)"
    }
}

public enum CallDetector {
    private static let monitor = CallMonitor()

    /// Returns `true` when a verified call is active (live mic/camera input or active Meeting Latch).
    /// Uses public CoreAudio/CoreMediaIO metadata only — zero Microphone/Camera TCC prompts.
    public static func isAnyInputDeviceActive() -> Bool {
        currentMediaAndCallSnapshot().isCallActive
    }

    /// Rich zero-TCC snapshot combining CoreAudio process objects, CoreMediaIO camera,
    /// IOKit display-sleep assertions, virtual-driver reliability, and Meeting Latch.
    public static func currentMediaAndCallSnapshot(
        frontmostPID: pid_t? = nil,
        frontmostBundleID: String? = nil,
        frontmostCoversScreen: Bool = false,
        now: Date = Date()
    ) -> MediaAndCallSnapshot {
        monitor.snapshot(
            frontmostPID: frontmostPID,
            frontmostBundleID: frontmostBundleID,
            frontmostCoversScreen: frontmostCoversScreen,
            now: now
        )
    }

    public static func startMonitoring() {
        monitor.start()
    }

    public static func stopMonitoring() {
        monitor.stop()
    }

    /// Public IOKit display-sleep assertion PIDs (zero TCC; reliably detects active video playback).
    public static func displaySleepAssertionPIDs() -> Set<pid_t> {
        var unmanaged: Unmanaged<CFDictionary>?
        guard IOPMCopyAssertionsByProcess(&unmanaged) == kIOReturnSuccess,
              let dict = unmanaged?.takeRetainedValue() as? [NSNumber: [[String: Any]]]
        else {
            return []
        }

        var result = Set<pid_t>()
        for (pidNum, assertions) in dict {
            for item in assertions {
                guard let type = item[kIOPMAssertionTypeKey as String] as? String else { continue }
                if type == (kIOPMAssertionTypePreventUserIdleDisplaySleep as String)
                    || type == (kIOPMAssertionTypeNoDisplaySleep as String)
                    || type == "PreventUserIdleDisplaySleep"
                    || type == "NoDisplaySleepAssertion"
                {
                    result.insert(pid_t(pidNum.int32Value))
                    break
                }
            }
        }
        return result
    }

    static func scanInputDevices() -> Bool {
        for device in audioDeviceIDs() {
            guard inputChannelCount(device: device) > 0 else { continue }
            if isDeviceRunningSomewhere(device) == true {
                return true
            }
        }
        return false
    }

    fileprivate static func audioDeviceIDs() -> [AudioDeviceID] {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var dataSize: UInt32 = 0
        let system = AudioObjectID(kAudioObjectSystemObject)
        guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &dataSize) == noErr, dataSize > 0 else {
            return []
        }
        let count = Int(dataSize) / MemoryLayout<AudioDeviceID>.size
        var devices = [AudioDeviceID](repeating: 0, count: count)
        let status = devices.withUnsafeMutableBufferPointer { buffer -> OSStatus in
            guard let base = buffer.baseAddress else { return -1 }
            return AudioObjectGetPropertyData(system, &address, 0, nil, &dataSize, base)
        }
        guard status == noErr else { return [] }
        return devices
    }

    fileprivate static func audioProcessObjectIDs() -> [AudioObjectID] {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyProcessObjectList,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var dataSize: UInt32 = 0
        let system = AudioObjectID(kAudioObjectSystemObject)
        guard AudioObjectGetPropertyDataSize(system, &address, 0, nil, &dataSize) == noErr, dataSize > 0 else {
            return []
        }
        let count = Int(dataSize) / MemoryLayout<AudioObjectID>.size
        var objects = [AudioObjectID](repeating: 0, count: count)
        let status = objects.withUnsafeMutableBufferPointer { buffer -> OSStatus in
            guard let base = buffer.baseAddress else { return -1 }
            return AudioObjectGetPropertyData(system, &address, 0, nil, &dataSize, base)
        }
        guard status == noErr else { return [] }
        return objects
    }

    fileprivate static func processBoolProperty(_ objectID: AudioObjectID, selector: AudioObjectPropertySelector) -> Bool? {
        var address = AudioObjectPropertyAddress(
            mSelector: selector,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var value: UInt32 = 0
        var size = UInt32(MemoryLayout<UInt32>.size)
        let status = AudioObjectGetPropertyData(objectID, &address, 0, nil, &size, &value)
        guard status == noErr else { return nil }
        return value != 0
    }

    fileprivate static func processBundleID(_ objectID: AudioObjectID) -> String? {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioProcessPropertyBundleID,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var cfString: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = AudioObjectGetPropertyData(objectID, &address, 0, nil, &size, &cfString)
        guard status == noErr, let str = cfString?.takeRetainedValue() as String? else {
            return nil
        }
        let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    fileprivate static func deviceName(_ device: AudioDeviceID) -> String? {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioObjectPropertyName,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var cfString: Unmanaged<CFString>?
        var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
        let status = AudioObjectGetPropertyData(device, &address, 0, nil, &size, &cfString)
        guard status == noErr, let str = cfString?.takeRetainedValue() as String? else {
            return nil
        }
        return str
    }

    fileprivate static func inputChannelCount(device: AudioDeviceID) -> Int {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyStreamConfiguration,
            mScope: kAudioDevicePropertyScopeInput,
            mElement: kAudioObjectPropertyElementMain
        )
        var dataSize: UInt32 = 0
        guard AudioObjectGetPropertyDataSize(device, &address, 0, nil, &dataSize) == noErr, dataSize > 0 else {
            return 0
        }
        let raw = UnsafeMutableRawPointer.allocate(
            byteCount: Int(dataSize),
            alignment: MemoryLayout<AudioBufferList>.alignment
        )
        defer { raw.deallocate() }
        guard AudioObjectGetPropertyData(device, &address, 0, nil, &dataSize, raw) == noErr else {
            return 0
        }
        let list = raw.assumingMemoryBound(to: AudioBufferList.self)
        let buffers = UnsafeMutableAudioBufferListPointer(list)
        return buffers.reduce(0) { $0 + Int($1.mNumberChannels) }
    }

    fileprivate static func isDeviceRunningSomewhere(_ device: AudioDeviceID) -> Bool? {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceIsRunningSomewhere,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var running: UInt32 = 0
        var dataSize = UInt32(MemoryLayout<UInt32>.size)
        let status = AudioObjectGetPropertyData(device, &address, 0, nil, &dataSize, &running)
        guard status == noErr else { return nil }
        return running != 0
    }

    // MARK: - CoreMediaIO (Zero-TCC Camera Running Check)

    fileprivate static func cameraDeviceIDs() -> [CMIODeviceID] {
        var address = CMIOObjectPropertyAddress(
            mSelector: CMIOObjectPropertySelector(kCMIOHardwarePropertyDevices),
            mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal),
            mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain)
        )
        var dataSize: UInt32 = 0
        guard CMIOObjectGetPropertyDataSize(CMIOObjectID(kCMIOObjectSystemObject), &address, 0, nil, &dataSize) == noErr,
              dataSize > 0
        else {
            return []
        }
        let count = Int(dataSize) / MemoryLayout<CMIODeviceID>.size
        var devices = [CMIODeviceID](repeating: 0, count: count)
        var dataUsed: UInt32 = 0
        let status = devices.withUnsafeMutableBufferPointer { buffer -> OSStatus in
            guard let base = buffer.baseAddress else { return -1 }
            return CMIOObjectGetPropertyData(
                CMIOObjectID(kCMIOObjectSystemObject),
                &address,
                0,
                nil,
                dataSize,
                &dataUsed,
                base
            )
        }
        guard status == noErr else { return [] }
        return devices
    }

    fileprivate static func isCameraRunningSomewhere(_ device: CMIODeviceID) -> Bool? {
        var address = CMIOObjectPropertyAddress(
            mSelector: CMIOObjectPropertySelector(kCMIODevicePropertyDeviceIsRunningSomewhere),
            mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal),
            mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain)
        )
        var running: UInt32 = 0
        var dataUsed: UInt32 = 0
        let status = CMIOObjectGetPropertyData(
            device,
            &address,
            0,
            nil,
            UInt32(MemoryLayout<UInt32>.size),
            &dataUsed,
            &running
        )
        guard status == noErr else { return nil }
        return running != 0
    }
}

/// Strictly event-driven CoreAudio (devices + process objects) & CoreMediaIO monitor.
/// Never polls CoreAudio on a timer, avoiding coreaudiod IPC pressure and memory growth.
private final class CallMonitor: @unchecked Sendable {
    let queue = DispatchQueue(label: "app.malexos.sensor.audio", qos: .utility)

    private let lock = NSLock()
    private var started = false
    private var registered = false

    private var cachedInputDeviceActive = false
    private var cachedProcessInputBundles: [String] = []
    private var cachedProcessOutputBundles: [String] = []
    private var cachedCameraActive = false
    private var latch = MeetingLatch()

    // Track continuous true-duration for virtual audio drivers to auto-degrade stuck drivers (>4h).
    private var virtualDeviceActiveSince: [AudioDeviceID: Date] = [:]
    private var unreliableVirtualDevices: Set<AudioDeviceID> = []

    private var boundInputDevices: Set<AudioDeviceID> = []
    private var devicesListener: AudioObjectPropertyListenerBlock?
    private var runningListeners: [AudioDeviceID: AudioObjectPropertyListenerBlock] = [:]

    private var processListListener: AudioObjectPropertyListenerBlock?
    private var boundProcesses: Set<AudioObjectID> = []
    private var processInputListeners: [AudioObjectID: AudioObjectPropertyListenerBlock] = [:]
    private var processOutputListeners: [AudioObjectID: AudioObjectPropertyListenerBlock] = [:]

    private var cameraDevicesListener: CMIOObjectPropertyListenerBlock?
    private var boundCameras: Set<CMIODeviceID> = []
    private var cameraRunningListeners: [CMIODeviceID: CMIOObjectPropertyListenerBlock] = [:]

    func start() {
        queue.async { [weak self] in
            self?.startOnQueue()
        }
    }

    func stop() {
        queue.async { [weak self] in
            self?.stopOnQueue()
        }
    }

    func snapshot(
        frontmostPID: pid_t?,
        frontmostBundleID: String?,
        frontmostCoversScreen: Bool,
        now: Date
    ) -> MediaAndCallSnapshot {
        let state = readCachedState()
        let assertionPIDs = CallDetector.displaySleepAssertionPIDs()
        let frontHasAssertion = frontmostPID.map { assertionPIDs.contains($0) } ?? false
        let anyDisplayAssertion = !assertionPIDs.isEmpty

        let filteredInputs = state.processInputBundles.filter { CallDetectorGuards.canAnchorCall(bundleID: $0) }
        let filteredOutputs = state.processOutputBundles.filter { !CallDetectorGuards.isIgnoredSystemDaemon(bundleID: $0) }

        let liveMic = !filteredInputs.isEmpty || (state.inputDeviceActive && state.processInputBundles.isEmpty)
        let liveCamera = state.cameraActive
        let liveAnchor = filteredInputs.first ?? (liveCamera && CallDetectorGuards.canAnchorCall(bundleID: frontmostBundleID) ? frontmostBundleID : nil)

        // Require non-daemon mic or camera evidence for live call.
        let hasLiveCallEvidence = liveMic || liveCamera
        let runningBundles = Set(NSWorkspace.shared.runningApplications.compactMap(\.bundleIdentifier))

        let callActive: Bool
        let latched: Bool
        let anchorBundle: String?
        lock.lock()
        let latchResult = latch.evaluate(
            now: now,
            hasLiveCallEvidence: hasLiveCallEvidence,
            liveAnchorBundleID: liveAnchor,
            runningBundleIDs: runningBundles
        )
        callActive = hasLiveCallEvidence || latchResult
        latched = !hasLiveCallEvidence && latchResult
        anchorBundle = liveAnchor ?? latch.currentAnchorBundleID
        lock.unlock()

        let audioOutputActive = !filteredOutputs.isEmpty
        let passiveMediaLikely = !callActive && (
            audioOutputActive
            || frontHasAssertion
            || (anyDisplayAssertion && frontmostCoversScreen)
        )

        return MediaAndCallSnapshot(
            isCallActive: callActive,
            isMicInputActive: liveMic,
            isCameraActive: liveCamera,
            isAudioOutputActive: audioOutputActive,
            hasDisplaySleepAssertion: frontHasAssertion || (anyDisplayAssertion && frontmostCoversScreen),
            meetingLatchActive: latched,
            activeCallBundleID: anchorBundle,
            activeOutputBundleIDs: filteredOutputs,
            isPassiveMediaLikely: passiveMediaLikely
        )
    }

    private func readCachedState() -> (
        inputDeviceActive: Bool,
        processInputBundles: [String],
        processOutputBundles: [String],
        cameraActive: Bool
    ) {
        lock.lock()
        let isReg = registered
        let snapshot = (cachedInputDeviceActive, cachedProcessInputBundles, cachedProcessOutputBundles, cachedCameraActive)
        lock.unlock()
        if isReg {
            return snapshot
        }
        // Fallback one-shot scan if startMonitoring() wasn't called yet.
        let deviceIn = CallDetector.scanInputDevices()
        return (deviceIn, [], [], false)
    }

    private func startOnQueue() {
        guard !started else { return }
        started = true

        // 1. CoreAudio Devices listener
        let devBlock: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async {
                self?.rebindInputDevices()
                self?.refreshInputDevices()
            }
        }
        devicesListener = devBlock
        var devAddr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let devStatus = AudioObjectAddPropertyListenerBlock(
            AudioObjectID(kAudioObjectSystemObject),
            &devAddr,
            queue,
            devBlock
        )
        if devStatus == noErr {
            rebindInputDevices()
            refreshInputDevices()
        }

        // 2. CoreAudio Process Object List listener (macOS 14+)
        let procBlock: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async {
                self?.rebindProcessObjects()
                self?.refreshProcessStates()
            }
        }
        processListListener = procBlock
        var procAddr = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyProcessObjectList,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &procAddr, queue, procBlock) == noErr {
            rebindProcessObjects()
            refreshProcessStates()
        }

        // 3. CoreMediaIO Camera Devices listener
        let camBlock: CMIOObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async {
                self?.rebindCameraDevices()
                self?.refreshCameraState()
            }
        }
        cameraDevicesListener = camBlock
        var camAddr = CMIOObjectPropertyAddress(
            mSelector: CMIOObjectPropertySelector(kCMIOHardwarePropertyDevices),
            mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal),
            mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain)
        )
        if CMIOObjectAddPropertyListenerBlock(CMIOObjectID(kCMIOObjectSystemObject), &camAddr, queue, camBlock) == noErr {
            rebindCameraDevices()
            refreshCameraState()
        }

        lock.lock()
        registered = true
        lock.unlock()
    }

    private func stopOnQueue() {
        guard started else { return }
        started = false

        if let devicesListener {
            var addr = AudioObjectPropertyAddress(
                mSelector: kAudioHardwarePropertyDevices,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, queue, devicesListener)
        }
        devicesListener = nil
        for device in Array(runningListeners.keys) { removeRunningListener(device: device) }
        boundInputDevices.removeAll()

        if let processListListener {
            var addr = AudioObjectPropertyAddress(
                mSelector: kAudioHardwarePropertyProcessObjectList,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            AudioObjectRemovePropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &addr, queue, processListListener)
        }
        processListListener = nil
        for proc in Array(boundProcesses) { removeProcessListeners(objectID: proc) }
        boundProcesses.removeAll()

        if let cameraDevicesListener {
            var addr = CMIOObjectPropertyAddress(
                mSelector: CMIOObjectPropertySelector(kCMIOHardwarePropertyDevices),
                mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal),
                mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain)
            )
            CMIOObjectRemovePropertyListenerBlock(CMIOObjectID(kCMIOObjectSystemObject), &addr, queue, cameraDevicesListener)
        }
        cameraDevicesListener = nil
        for cam in Array(cameraRunningListeners.keys) { removeCameraListener(device: cam) }
        boundCameras.removeAll()

        lock.lock()
        registered = false
        cachedInputDeviceActive = false
        cachedProcessInputBundles = []
        cachedProcessOutputBundles = []
        cachedCameraActive = false
        latch.resetLatch()
        lock.unlock()
    }

    // MARK: - Input Device Binding

    private func rebindInputDevices() {
        let inputs = Set(CallDetector.audioDeviceIDs().filter { CallDetector.inputChannelCount(device: $0) > 0 })
        for removed in boundInputDevices.subtracting(inputs) { removeRunningListener(device: removed) }
        for added in inputs.subtracting(boundInputDevices) { addRunningListener(device: added) }
        boundInputDevices = inputs
    }

    private func addRunningListener(device: AudioDeviceID) {
        let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async { self?.refreshInputDevices() }
        }
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceIsRunningSomewhere,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectAddPropertyListenerBlock(device, &addr, queue, block) == noErr {
            runningListeners[device] = block
        }
    }

    private func removeRunningListener(device: AudioDeviceID) {
        guard let block = runningListeners.removeValue(forKey: device) else { return }
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceIsRunningSomewhere,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectRemovePropertyListenerBlock(device, &addr, queue, block)
        virtualDeviceActiveSince.removeValue(forKey: device)
    }

    private func refreshInputDevices() {
        let now = Date()
        var active = false
        for device in boundInputDevices {
            guard let running = CallDetector.isDeviceRunningSomewhere(device) else { continue }
            let isVirtual = CallDetectorGuards.isVirtualAudioDriver(name: CallDetector.deviceName(device))
            if isVirtual {
                if running {
                    let since = virtualDeviceActiveSince[device] ?? now
                    virtualDeviceActiveSince[device] = since
                    if now.timeIntervalSince(since) >= CallDetectorGuards.virtualDriverStuckThresholdSec {
                        unreliableVirtualDevices.insert(device)
                    }
                    if !unreliableVirtualDevices.contains(device) {
                        active = true
                    }
                } else {
                    virtualDeviceActiveSince.removeValue(forKey: device)
                    unreliableVirtualDevices.remove(device)
                }
            } else if running {
                active = true
            }
        }
        lock.lock()
        cachedInputDeviceActive = active
        lock.unlock()
    }

    // MARK: - Process Object Binding

    private func rebindProcessObjects() {
        let current = Set(CallDetector.audioProcessObjectIDs())
        for removed in boundProcesses.subtracting(current) { removeProcessListeners(objectID: removed) }
        for added in current.subtracting(boundProcesses) { addProcessListeners(objectID: added) }
        boundProcesses = current
    }

    private func addProcessListeners(objectID: AudioObjectID) {
        let inBlock: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async { self?.refreshProcessStates() }
        }
        var inAddr = AudioObjectPropertyAddress(
            mSelector: kAudioProcessPropertyIsRunningInput,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectAddPropertyListenerBlock(objectID, &inAddr, queue, inBlock) == noErr {
            processInputListeners[objectID] = inBlock
        }

        let outBlock: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async { self?.refreshProcessStates() }
        }
        var outAddr = AudioObjectPropertyAddress(
            mSelector: kAudioProcessPropertyIsRunningOutput,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        if AudioObjectAddPropertyListenerBlock(objectID, &outAddr, queue, outBlock) == noErr {
            processOutputListeners[objectID] = outBlock
        }
    }

    private func removeProcessListeners(objectID: AudioObjectID) {
        if let block = processInputListeners.removeValue(forKey: objectID) {
            var addr = AudioObjectPropertyAddress(
                mSelector: kAudioProcessPropertyIsRunningInput,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            AudioObjectRemovePropertyListenerBlock(objectID, &addr, queue, block)
        }
        if let block = processOutputListeners.removeValue(forKey: objectID) {
            var addr = AudioObjectPropertyAddress(
                mSelector: kAudioProcessPropertyIsRunningOutput,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            AudioObjectRemovePropertyListenerBlock(objectID, &addr, queue, block)
        }
    }

    private func refreshProcessStates() {
        var inputBundles: [String] = []
        var outputBundles: [String] = []
        for proc in boundProcesses {
            let runningIn = CallDetector.processBoolProperty(proc, selector: kAudioProcessPropertyIsRunningInput) ?? false
            let runningOut = CallDetector.processBoolProperty(proc, selector: kAudioProcessPropertyIsRunningOutput) ?? false
            guard runningIn || runningOut else { continue }
            let bundle = CallDetector.processBundleID(proc) ?? "unknown.audio.process"
            if runningIn {
                inputBundles.append(bundle)
            }
            if runningOut {
                outputBundles.append(bundle)
            }
        }
        lock.lock()
        cachedProcessInputBundles = inputBundles
        cachedProcessOutputBundles = outputBundles
        lock.unlock()
    }

    // MARK: - CoreMediaIO Camera Binding

    private func rebindCameraDevices() {
        let cameras = Set(CallDetector.cameraDeviceIDs())
        for removed in boundCameras.subtracting(cameras) { removeCameraListener(device: removed) }
        for added in cameras.subtracting(boundCameras) { addCameraListener(device: added) }
        boundCameras = cameras
    }

    private func addCameraListener(device: CMIODeviceID) {
        let block: CMIOObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async { self?.refreshCameraState() }
        }
        var addr = CMIOObjectPropertyAddress(
            mSelector: CMIOObjectPropertySelector(kCMIODevicePropertyDeviceIsRunningSomewhere),
            mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal),
            mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain)
        )
        if CMIOObjectAddPropertyListenerBlock(device, &addr, queue, block) == noErr {
            cameraRunningListeners[device] = block
        }
    }

    private func removeCameraListener(device: CMIODeviceID) {
        guard let block = cameraRunningListeners.removeValue(forKey: device) else { return }
        var addr = CMIOObjectPropertyAddress(
            mSelector: CMIOObjectPropertySelector(kCMIODevicePropertyDeviceIsRunningSomewhere),
            mScope: CMIOObjectPropertyScope(kCMIOObjectPropertyScopeGlobal),
            mElement: CMIOObjectPropertyElement(kCMIOObjectPropertyElementMain)
        )
        CMIOObjectRemovePropertyListenerBlock(device, &addr, queue, block)
    }

    private func refreshCameraState() {
        var active = false
        for cam in boundCameras {
            if CallDetector.isCameraRunningSomewhere(cam) == true {
                active = true
                break
            }
        }
        lock.lock()
        cachedCameraActive = active
        lock.unlock()
    }
}
