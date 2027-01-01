import AppKit
import SwiftUI

/// Monochrome Obsidian palette. Biological colors are reserved for WHOOP / sleep / hydration.
public enum ObsidianTokens {
    public static let backgroundHex = "#0E0E0E"
    public static let surfaceHex = "#141313"
    public static let surfaceLowHex = "#1C1B1C"
    public static let surfaceContainerHex = "#201F20"
    public static let hairlineSubtleHex = "#2A292D"
    public static let hairlineHex = "#47464B"
    public static let primaryTextHex = "#E5E2E1"
    public static let secondaryTextHex = "#C8C5CB"
    public static let mutedTextHex = "#9A9695"
    public static let pressFillHex = "#2B2A2A"

    /// Menu-bar unknown recovery dots stay on this hex; `MenuBarCompanionTests` pins it.
    public static let menuBarUnknownDotHex = "#919095"

    public static let recoveryGreenHex = "#1FD66C"
    public static let recoveryAmberHex = "#F59E0B"
    public static let recoveryRedHex = "#EF4444"
    public static let sleepIndigoHex = "#818CF8"
    public static let waterCyanHex = "#22D3EE"

    public static let backgroundNS = nsColor(backgroundHex)
    public static let surfaceNS = nsColor(surfaceHex)
    public static let surfaceLowNS = nsColor(surfaceLowHex)
    public static let surfaceContainerNS = nsColor(surfaceContainerHex)
    public static let hairlineSubtleNS = nsColor(hairlineSubtleHex)
    public static let hairlineNS = nsColor(hairlineHex)
    public static let primaryTextNS = nsColor(primaryTextHex)
    public static let secondaryTextNS = nsColor(secondaryTextHex)
    public static let mutedTextNS = nsColor(mutedTextHex)
    public static let pressFillNS = nsColor(pressFillHex)

    public static let recoveryGreenNS = nsColor(recoveryGreenHex)
    public static let recoveryAmberNS = nsColor(recoveryAmberHex)
    public static let recoveryRedNS = nsColor(recoveryRedHex)
    public static let sleepIndigoNS = nsColor(sleepIndigoHex)
    public static let waterCyanNS = nsColor(waterCyanHex)

    public static let background = Color(nsColor: backgroundNS)
    public static let surface = Color(nsColor: surfaceNS)
    public static let surfaceLow = Color(nsColor: surfaceLowNS)
    public static let surfaceContainer = Color(nsColor: surfaceContainerNS)
    public static let hairlineSubtle = Color(nsColor: hairlineSubtleNS)
    public static let hairline = Color(nsColor: hairlineNS)
    public static let primaryText = Color(nsColor: primaryTextNS)
    public static let secondaryText = Color(nsColor: secondaryTextNS)
    public static let mutedText = Color(nsColor: mutedTextNS)
    public static let pressFill = Color(nsColor: pressFillNS)

    public static let recoveryGreen = Color(nsColor: recoveryGreenNS)
    public static let recoveryAmber = Color(nsColor: recoveryAmberNS)
    public static let recoveryRed = Color(nsColor: recoveryRedNS)
    public static let sleepIndigo = Color(nsColor: sleepIndigoNS)
    public static let waterCyan = Color(nsColor: waterCyanNS)

    public static func nsColor(_ hex: String) -> NSColor {
        var cleaned = hex.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        if cleaned.hasPrefix("#") {
            cleaned.removeFirst()
        }
        guard cleaned.count == 6, let value = UInt32(cleaned, radix: 16) else {
            return NSColor.black
        }
        let red = CGFloat((value >> 16) & 0xFF) / 255.0
        let green = CGFloat((value >> 8) & 0xFF) / 255.0
        let blue = CGFloat(value & 0xFF) / 255.0
        return NSColor(srgbRed: red, green: green, blue: blue, alpha: 1.0)
    }

    public static func color(_ hex: String) -> Color {
        Color(nsColor: nsColor(hex))
    }

    public static func recoveryColor(zone: RecoveryZone, score: Double?) -> Color {
        Color(nsColor: HUDTitleFormatter.recoveryDotColor(zone: zone, recoveryScore: score))
    }
}
