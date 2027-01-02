// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MalexOS",
    platforms: [
        .macOS(.v15)
    ],
    products: [
        .library(name: "MalexOSCore", targets: ["MalexOSCore"]),
        .executable(name: "MalexOS", targets: ["MalexOS"]),
        .executable(name: "MalexOSTestRunner", targets: ["MalexOSTestRunner"])
    ],
    targets: [
        .target(
            name: "MalexOSCore",
            path: "Sources/MalexOSCore",
            linkerSettings: [
                .linkedFramework("AppKit"),
                .linkedFramework("SwiftUI"),
                .linkedFramework("WebKit"),
                .linkedFramework("Vision"),
                .linkedFramework("Carbon"),
                .linkedFramework("UserNotifications"),
                .linkedFramework("ServiceManagement"),
                .linkedFramework("CoreAudio"),
                .linkedFramework("CoreMediaIO"),
                .linkedFramework("ScreenCaptureKit"),
                .linkedFramework("ApplicationServices"),
                .linkedFramework("Security"),
                .linkedFramework("IOKit"),
                .linkedFramework("AVFoundation")
            ]
        ),
        .executableTarget(
            name: "MalexOS",
            dependencies: ["MalexOSCore"],
            path: "Sources/MalexOS"
        ),
        .executableTarget(
            name: "MalexOSTestRunner",
            dependencies: ["MalexOSCore"],
            path: "Tests/MalexOSTestRunner"
        )
    ],
    swiftLanguageModes: [.v5]
)
