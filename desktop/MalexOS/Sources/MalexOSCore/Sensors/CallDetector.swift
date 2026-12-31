import CoreAudio
import Foundation

public enum CallDetector {
    private static let monitor = CallMonitor()

    /// Returns `true` when any macOS audio input device is currently running.
    /// Uses CoreAudio device metadata only — no microphone capture and no permission prompt.
    public static func isAnyInputDeviceActive() -> Bool {
        if monitor.listenersActive {
            return monitor.cachedIsCall
        }
        return scanInputDevices()
    }

    public static func startMonitoring() {
        monitor.start()
    }

    public static func stopMonitoring() {
        monitor.stop()
    }

    static func scanInputDevices() -> Bool {
        for device in audioDeviceIDs() {
            guard inputChannelCount(device: device) > 0 else { continue }
            if isDeviceRunningSomewhere(device) {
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

    fileprivate static func isDeviceRunningSomewhere(_ device: AudioDeviceID) -> Bool {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceIsRunningSomewhere,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var running: UInt32 = 0
        var dataSize = UInt32(MemoryLayout<UInt32>.size)
        let status = AudioObjectGetPropertyData(device, &address, 0, nil, &dataSize, &running)
        return status == noErr && running != 0
    }
}

/// Event-driven CoreAudio monitor. Listener callbacks hop onto `queue` before mutating state.
private final class CallMonitor: @unchecked Sendable {
    let queue = DispatchQueue(label: "app.malexos.sensor.audio", qos: .utility)

    private let lock = NSLock()
    private var started = false
    private var registered = false
    private var cachedCall = false
    private var boundInputDevices: Set<AudioDeviceID> = []
    private var devicesListener: AudioObjectPropertyListenerBlock?
    private var runningListeners: [AudioDeviceID: AudioObjectPropertyListenerBlock] = [:]

    var listenersActive: Bool {
        lock.lock()
        defer { lock.unlock() }
        return registered
    }

    var cachedIsCall: Bool {
        lock.lock()
        defer { lock.unlock() }
        return cachedCall
    }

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

    private func startOnQueue() {
        guard !started else { return }
        started = true

        let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async {
                self?.rebindInputDevices()
                self?.refreshCachedCallFlag()
            }
        }
        devicesListener = block

        var address = AudioObjectPropertyAddress(
            mSelector: kAudioHardwarePropertyDevices,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let status = AudioObjectAddPropertyListenerBlock(
            AudioObjectID(kAudioObjectSystemObject),
            &address,
            queue,
            block
        )
        guard status == noErr else {
            started = false
            devicesListener = nil
            setRegistered(false)
            return
        }

        setRegistered(true)
        rebindInputDevices()
        refreshCachedCallFlag()
    }

    private func stopOnQueue() {
        guard started else { return }
        started = false

        if let devicesListener {
            var address = AudioObjectPropertyAddress(
                mSelector: kAudioHardwarePropertyDevices,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            AudioObjectRemovePropertyListenerBlock(
                AudioObjectID(kAudioObjectSystemObject),
                &address,
                queue,
                devicesListener
            )
        }
        devicesListener = nil
        unbindAllInputDevices()
        setRegistered(false)
        setCachedCall(false)
    }

    private func rebindInputDevices() {
        let inputs = Set(CallDetector.audioDeviceIDs().filter { CallDetector.inputChannelCount(device: $0) > 0 })
        let removed = boundInputDevices.subtracting(inputs)
        let added = inputs.subtracting(boundInputDevices)

        for device in removed {
            removeRunningListener(device: device)
        }
        for device in added {
            addRunningListener(device: device)
        }
        boundInputDevices = inputs
    }

    private func addRunningListener(device: AudioDeviceID) {
        let block: AudioObjectPropertyListenerBlock = { [weak self] _, _ in
            self?.queue.async {
                self?.refreshCachedCallFlag()
            }
        }
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceIsRunningSomewhere,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        let status = AudioObjectAddPropertyListenerBlock(device, &address, queue, block)
        if status == noErr {
            runningListeners[device] = block
        }
    }

    private func removeRunningListener(device: AudioDeviceID) {
        guard let block = runningListeners.removeValue(forKey: device) else { return }
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioDevicePropertyDeviceIsRunningSomewhere,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        AudioObjectRemovePropertyListenerBlock(device, &address, queue, block)
    }

    private func unbindAllInputDevices() {
        for device in Array(runningListeners.keys) {
            removeRunningListener(device: device)
        }
        boundInputDevices.removeAll()
    }

    private func refreshCachedCallFlag() {
        var active = false
        for device in boundInputDevices {
            if CallDetector.isDeviceRunningSomewhere(device) {
                active = true
                break
            }
        }
        setCachedCall(active)
    }

    private func setRegistered(_ value: Bool) {
        lock.lock()
        registered = value
        lock.unlock()
    }

    private func setCachedCall(_ value: Bool) {
        lock.lock()
        cachedCall = value
        lock.unlock()
    }
}
