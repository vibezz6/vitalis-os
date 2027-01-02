import Foundation
import MalexOSCore

let runner = TestSuiteRunner()
print("MalexOSCore Test Suite")
DesktopModelsTests.run(runner)
HUDTitleFormatterTests.run(runner)
PrivacyBlacklistTests.run(runner)
ActivityBlockAggregatorTests.run(runner)
OCRAndGuardTests.run(runner)
FocusAutomationTests.run(runner)
MenuBarCompanionTests.run(runner)
CraftPolishTests.run(runner)
PerfEngineTests.run(runner)
Wave19HUDTests.run(runner)
Wave20CaptureRitualTests.run(runner)
WaveUI3CraftTests.run(runner)
Wave22SyncDebugTests.run(runner)
SnapNoteStudioTests.run(runner)
Wave23MenuBarOSTests.run(runner)
V2EnginesTests.run(runner)
Wave2LongevityTests.run(runner)
V212PermissionsAndCaptureTests.run(runner)
V31PrecisionSensorsTests.run(runner)
V32PhaseATests.run(runner)

print("\nSummary: \(runner.passed) passed, \(runner.failed) failed")
if runner.failed > 0 {
    exit(1)
}
