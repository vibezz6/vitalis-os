import Foundation

struct TestFailure: Error, CustomStringConvertible {
    let message: String
    var description: String { message }
}

final class TestSuiteRunner {
    private(set) var passed = 0
    private(set) var failed = 0

    func test(_ name: String, _ block: () throws -> Void) {
        do {
            try block()
            passed += 1
            print("  ✓ \(name)")
        } catch {
            failed += 1
            print("  ✗ \(name): \(error)")
        }
    }

    func expect(_ condition: @autoclosure () -> Bool, _ message: String = "Assertion failed", file: StaticString = #file, line: UInt = #line) throws {
        if !condition() {
            throw TestFailure(message: "\(message) (\(file):\(line))")
        }
    }

    func expectEqual<T: Equatable>(_ lhs: T, _ rhs: T, _ message: String = "", file: StaticString = #file, line: UInt = #line) throws {
        if lhs != rhs {
            let prefix = message.isEmpty ? "" : "\(message) — "
            throw TestFailure(message: "\(prefix)expected \(rhs), got \(lhs) (\(file):\(line))")
        }
    }
}
