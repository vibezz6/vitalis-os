import Foundation
import MalexOSCore

let runner = TestSuiteRunner()
print("MalexOSCore Test Suite")
DesktopModelsTests.run(runner)
HUDTitleFormatterTests.run(runner)
PrivacyBlacklistTests.run(runner)
ActivityBlockAggregatorTests.run(runner)
OCRAndGuardTests.run(runner)

print("\nSummary: \(runner.passed) passed, \(runner.failed) failed")
if runner.failed > 0 {
    exit(1)
}
