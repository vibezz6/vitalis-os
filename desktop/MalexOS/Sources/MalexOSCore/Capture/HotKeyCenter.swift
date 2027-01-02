import AppKit
import Carbon
import Foundation

@MainActor
public final class HotKeyCenter {
    private let onSpotlight: () -> Void
    private let onScreenOCR: () -> Void
    private let onBottle: () -> Void
    private let onFocus: () -> Void
    private let onRegionOCR: () -> Void
    private let onParkingLot: () -> Void

    private var spotlightHotKey: EventHotKeyRef?
    private var ocrHotKey: EventHotKeyRef?
    private var bottleHotKey: EventHotKeyRef?
    private var focusHotKey: EventHotKeyRef?
    private var regionOCRHotKey: EventHotKeyRef?
    private var parkingLotHotKey: EventHotKeyRef?
    private var handlerRef: EventHandlerRef?
    private var registered = false

    public init(
        onSpotlight: @escaping () -> Void = {},
        onScreenOCR: @escaping () -> Void = {},
        onBottle: @escaping () -> Void = {},
        onFocus: @escaping () -> Void = {},
        onRegionOCR: @escaping () -> Void = {},
        onParkingLot: @escaping () -> Void = {}
    ) {
        self.onSpotlight = onSpotlight
        self.onScreenOCR = onScreenOCR
        self.onBottle = onBottle
        self.onFocus = onFocus
        self.onRegionOCR = onRegionOCR
        self.onParkingLot = onParkingLot
    }

    @discardableResult
    public func registerAll(enablement: HotKeyEnablement = .allEnabled) -> [String] {
        unregisterAll()
        guard enablement.masterEnabled else { return [] }

        var warnings: [String] = []
        var eventType = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard),
            eventKind: UInt32(kEventHotKeyPressed)
        )

        let userData = Unmanaged.passUnretained(self).toOpaque()
        let installStatus = InstallEventHandler(
            GetApplicationEventTarget(),
            malexHotKeyEventHandler,
            1,
            &eventType,
            userData,
            &handlerRef
        )
        if installStatus != noErr {
            warnings.append("Could not install the MalexOS hotkey handler (\(installStatus)).")
            return warnings
        }

        HotKeyCenterRuntime.current = self

        if enablement.isEnabled(.spotlight),
           let warning = registerHotKey(
            id: 1,
            keyCode: UInt32(kVK_Space),
            modifiers: UInt32(optionKey),
            label: "⌥Space",
            storage: &spotlightHotKey
           ) {
            warnings.append(warning)
        }

        if enablement.isEnabled(.ocr),
           let warning = registerHotKey(
            id: 2,
            keyCode: UInt32(kVK_ANSI_V),
            modifiers: UInt32(cmdKey | shiftKey),
            label: "⌘⇧V",
            storage: &ocrHotKey
           ) {
            warnings.append(warning)
        }

        if enablement.isEnabled(.bottle),
           let warning = registerHotKey(
            id: 3,
            keyCode: UInt32(kVK_ANSI_B),
            modifiers: UInt32(cmdKey | shiftKey),
            label: "⌘⇧B",
            storage: &bottleHotKey
           ) {
            warnings.append(warning)
        }

        if enablement.isEnabled(.focus),
           let warning = registerHotKey(
            id: 4,
            keyCode: UInt32(kVK_ANSI_F),
            modifiers: UInt32(cmdKey | shiftKey),
            label: "⌘⇧F",
            storage: &focusHotKey
           ) {
            warnings.append(warning)
        }

        if enablement.isEnabled(.regionOCR),
           let warning = registerHotKey(
            id: 5,
            keyCode: UInt32(kVK_ANSI_R),
            modifiers: UInt32(cmdKey | shiftKey),
            label: "⌘⇧R",
            storage: &regionOCRHotKey
           ) {
            warnings.append(warning)
        }

        if enablement.isEnabled(.spotlight),
           let warning = registerHotKey(
            id: 6,
            keyCode: UInt32(kVK_ANSI_P),
            modifiers: UInt32(cmdKey | shiftKey),
            label: "⌘⇧P",
            storage: &parkingLotHotKey
           ) {
            warnings.append(warning)
        }

        registered = true
        return warnings
    }

    public func unregisterAll() {
        if let spotlightHotKey {
            UnregisterEventHotKey(spotlightHotKey)
            self.spotlightHotKey = nil
        }
        if let ocrHotKey {
            UnregisterEventHotKey(ocrHotKey)
            self.ocrHotKey = nil
        }
        if let bottleHotKey {
            UnregisterEventHotKey(bottleHotKey)
            self.bottleHotKey = nil
        }
        if let focusHotKey {
            UnregisterEventHotKey(focusHotKey)
            self.focusHotKey = nil
        }
        if let regionOCRHotKey {
            UnregisterEventHotKey(regionOCRHotKey)
            self.regionOCRHotKey = nil
        }
        if let parkingLotHotKey {
            UnregisterEventHotKey(parkingLotHotKey)
            self.parkingLotHotKey = nil
        }
        if let handlerRef {
            RemoveEventHandler(handlerRef)
            self.handlerRef = nil
        }
        if HotKeyCenterRuntime.current === self {
            HotKeyCenterRuntime.current = nil
        }
        registered = false
    }

    fileprivate func handleHotKey(id: UInt32) {
        switch id {
        case 1:
            onSpotlight()
        case 2:
            onScreenOCR()
        case 3:
            onBottle()
        case 4:
            onFocus()
        case 5:
            onRegionOCR()
        case 6:
            onParkingLot()
        default:
            break
        }
    }

    private func registerHotKey(
        id: UInt32,
        keyCode: UInt32,
        modifiers: UInt32,
        label: String,
        storage: inout EventHotKeyRef?
    ) -> String? {
        let hotKeyID = EventHotKeyID(signature: malexHotKeySignature, id: id)
        var ref: EventHotKeyRef?
        let status = RegisterEventHotKey(
            keyCode,
            modifiers,
            hotKeyID,
            GetApplicationEventTarget(),
            0,
            &ref
        )
        if status == noErr {
            storage = ref
            return nil
        }
        if status == eventHotKeyExistsErr {
            return "\(label) is already in use by another app."
        }
        return "Could not register \(label) (\(status))."
    }
}

private let malexHotKeySignature: OSType = 0x4D4C5831 // 'MLX1'

private enum HotKeyCenterRuntime {
    static weak var current: HotKeyCenter?
}

private func malexHotKeyEventHandler(
    _ nextHandler: EventHandlerCallRef?,
    _ event: EventRef?,
    _ userData: UnsafeMutableRawPointer?
) -> OSStatus {
    guard let event else { return OSStatus(eventNotHandledErr) }

    var hotKeyID = EventHotKeyID()
    let status = GetEventParameter(
        event,
        EventParamName(kEventParamDirectObject),
        EventParamType(typeEventHotKeyID),
        nil,
        MemoryLayout<EventHotKeyID>.size,
        nil,
        &hotKeyID
    )
    guard status == noErr, hotKeyID.signature == malexHotKeySignature else {
        return OSStatus(eventNotHandledErr)
    }

    let hotKeyNumericID = hotKeyID.id
    DispatchQueue.main.async {
        HotKeyCenterRuntime.current?.handleHotKey(id: hotKeyNumericID)
    }
    return noErr
}
