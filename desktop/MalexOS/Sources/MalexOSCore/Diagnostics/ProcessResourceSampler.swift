import Darwin
import Foundation

public struct ProcessResourceSample: Sendable, Equatable {
    public let hostMemoryMB: Double
    public let webkitMemoryMB: Double
    public let webkitProcessCount: Int
    public let lowPowerMode: Bool
    public let thermalState: String

    public init(
        hostMemoryMB: Double,
        webkitMemoryMB: Double,
        webkitProcessCount: Int,
        lowPowerMode: Bool,
        thermalState: String
    ) {
        self.hostMemoryMB = hostMemoryMB
        self.webkitMemoryMB = webkitMemoryMB
        self.webkitProcessCount = webkitProcessCount
        self.lowPowerMode = lowPowerMode
        self.thermalState = thermalState
    }
}

public enum ProcessResourceSampler {
    public static func sample() -> ProcessResourceSample {
        let children = webKitChildren()
        return ProcessResourceSample(
            hostMemoryMB: hostMemoryMB(),
            webkitMemoryMB: children.memoryMB,
            webkitProcessCount: children.count,
            lowPowerMode: ProcessInfo.processInfo.isLowPowerModeEnabled,
            thermalState: thermalStateLabel(ProcessInfo.processInfo.thermalState)
        )
    }

    public static func hostMemoryMB() -> Double {
        if let footprint = physFootprintBytes() {
            return Double(footprint) / 1_048_576.0
        }
        if let resident = residentSizeBytes() {
            return Double(resident) / 1_048_576.0
        }
        return 0
    }

    public static func thermalStateLabel(_ state: ProcessInfo.ThermalState) -> String {
        switch state {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return "unknown"
        }
    }

    private static func physFootprintBytes() -> UInt64? {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) { pointer -> kern_return_t in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { rebound in
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), rebound, &count)
            }
        }
        guard kr == KERN_SUCCESS else { return nil }
        return info.phys_footprint
    }

    private static func residentSizeBytes() -> UInt64? {
        var info = mach_task_basic_info()
        var count = mach_msg_type_number_t(MemoryLayout<mach_task_basic_info>.size / MemoryLayout<natural_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) { pointer -> kern_return_t in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { rebound in
                task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), rebound, &count)
            }
        }
        guard kr == KERN_SUCCESS else { return nil }
        return UInt64(info.resident_size)
    }

    private static func webKitChildren() -> (memoryMB: Double, count: Int) {
        let childPIDs = listChildPIDs(of: getpid())
        var totalBytes: UInt64 = 0
        var count = 0
        for pid in childPIDs {
            guard pid > 0 else { continue }
            let name = processName(pid: pid).lowercased()
            let looksLikeWebKit = name.contains("webkit")
                || name.contains("webcontent")
                || name.contains("networking")
                || name.contains("gpu")
            guard looksLikeWebKit || childPIDs.count <= 8 else { continue }
            count += 1
            totalBytes += processMemoryBytes(pid: pid)
        }
        return (Double(totalBytes) / 1_048_576.0, count)
    }

    private static func listChildPIDs(of parent: pid_t) -> [pid_t] {
        var buffer = [pid_t](repeating: 0, count: 256)
        let filled = buffer.withUnsafeMutableBytes { raw -> Int32 in
            guard let base = raw.baseAddress else { return 0 }
            return proc_listchildpids(parent, base, Int32(raw.count))
        }
        guard filled > 0 else { return [] }
        let count = min(Int(filled), buffer.count)
        // Some Darwin builds return a byte count; tolerate both.
        if count > 0, buffer[0] > 0, filled <= Int32(buffer.count) {
            return Array(buffer.prefix(count)).filter { $0 > 0 }
        }
        let pidCount = min(Int(filled) / MemoryLayout<pid_t>.size, buffer.count)
        return Array(buffer.prefix(max(0, pidCount))).filter { $0 > 0 }
    }

    private static func processName(pid: pid_t) -> String {
        var buffer = [CChar](repeating: 0, count: 256)
        let length = proc_name(pid, &buffer, UInt32(buffer.count))
        guard length > 0 else { return "" }
        return String(cString: buffer)
    }

    private static func processMemoryBytes(pid: pid_t) -> UInt64 {
        var info = rusage_info_v2()
        let rc = withUnsafeMutablePointer(to: &info) { pointer -> Int32 in
            pointer.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { rebound in
                proc_pid_rusage(pid, RUSAGE_INFO_V2, rebound)
            }
        }
        guard rc == 0 else { return 0 }
        if info.ri_phys_footprint > 0 {
            return info.ri_phys_footprint
        }
        return info.ri_resident_size
    }
}
