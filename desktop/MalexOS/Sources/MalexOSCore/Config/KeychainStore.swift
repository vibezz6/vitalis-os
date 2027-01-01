import Foundation
import Security

public enum KeychainStoreError: Error, LocalizedError, Equatable {
    case encodingFailed
    case unexpectedStatus(OSStatus)

    public var errorDescription: String? {
        switch self {
        case .encodingFailed:
            return "Could not encode session credentials."
        case .unexpectedStatus:
            return "Keychain operation failed."
        }
    }
}

public final class KeychainStore: @unchecked Sendable {
    public static let shared = KeychainStore()

    public static let service = "app.malexos.desktop"
    public static let account = "session-credentials"

    private let lock = NSLock()
    private var cachedCredentials: DesktopSessionCredentials?
    private var cacheLoaded = false

    public init() {}

    public func save(_ credentials: DesktopSessionCredentials) throws {
        let encoder = JSONEncoder()
        guard let data = try? encoder.encode(credentials) else {
            throw KeychainStoreError.encodingFailed
        }

        lock.lock()
        defer { lock.unlock() }

        let query = baseQuery()
        SecItemDelete(query as CFDictionary)

        var add = query
        add[kSecValueData as String] = data
        add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly

        let status = SecItemAdd(add as CFDictionary, nil)
        guard status == errSecSuccess else {
            cachedCredentials = nil
            cacheLoaded = false
            throw KeychainStoreError.unexpectedStatus(status)
        }
        cachedCredentials = credentials
        cacheLoaded = true
    }

    public func load() -> DesktopSessionCredentials? {
        lock.lock()
        defer { lock.unlock() }

        if cacheLoaded {
            return cachedCredentials
        }

        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else {
            cachedCredentials = nil
            cacheLoaded = true
            return nil
        }
        guard let decoded = try? JSONDecoder().decode(DesktopSessionCredentials.self, from: data) else {
            cachedCredentials = nil
            cacheLoaded = false
            return nil
        }
        cachedCredentials = decoded
        cacheLoaded = true
        return decoded
    }

    public func clear() {
        lock.lock()
        defer { lock.unlock() }
        SecItemDelete(baseQuery() as CFDictionary)
        cachedCredentials = nil
        cacheLoaded = true
    }

    public func hasCredentials() -> Bool {
        load() != nil
    }

    private func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: Self.service,
            kSecAttrAccount as String: Self.account
        ]
    }
}
