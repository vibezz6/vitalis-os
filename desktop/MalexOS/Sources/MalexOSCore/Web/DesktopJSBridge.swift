import Foundation
import WebKit

public enum DesktopJSBridge {
    public static let handlerName = "malexDesktop"
    public static let version = "1.0.0"
    public static let platform = "macos"

    public static func userScript(appHost: String) -> WKUserScript {
        userScript(trustedHosts: [appHost])
    }

    public static func userScript(trustedHosts: [String]) -> WKUserScript {
        let source = injectionSource(trustedHosts: trustedHosts)
        return WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true)
    }

    public static func injectionSource(appHost: String) -> String {
        injectionSource(trustedHosts: [appHost])
    }

    public static func injectionSource(trustedHosts: [String]) -> String {
        let hosts = trustedHosts
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
            .filter { !$0.isEmpty }
        let hostsLiteral = jsonStringArray(hosts)
        return """
        (function() {
          try {
            var trusted = \(hostsLiteral);
            var host = (window.location && window.location.hostname ? window.location.hostname : '').toLowerCase();
            if (!trusted.length || trusted.indexOf(host) === -1) { return; }
            if (window.malexDesktop && window.malexDesktop.isDesktop) { return; }
            window.malexDesktop = {
              version: '1.0.0',
              platform: 'macos',
              isDesktop: true,
              capabilities: { ocr: true, telemetry: true, hologram: true, hotkeys: true, menuBar: true },
              post: function(type, payload) {
                try {
                  window.webkit.messageHandlers.malexDesktop.postMessage({ type: type, payload: payload || {} });
                } catch (e) {}
              }
            };
          } catch (e) {}
        })();
        """
    }

    public static func pairScript(label: String, deviceId: String, appVersion: String = version) -> String {
        let body: [String: String] = [
            "label": label,
            "deviceId": deviceId,
            "appVersion": appVersion
        ]
        let bodyJSON: String
        if let data = try? JSONSerialization.data(withJSONObject: body, options: []),
           let encoded = String(data: data, encoding: .utf8) {
            bodyJSON = encoded
        } else {
            bodyJSON = "{\"label\":\"Mac\",\"appVersion\":\"1.0.0\"}"
        }

        return """
        (function() {
          function postPairFailed(status) {
            try {
              if (window.malexDesktop && typeof window.malexDesktop.post === 'function') {
                window.malexDesktop.post('pairFailed', { status: status || 0 });
              } else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.malexDesktop) {
                window.webkit.messageHandlers.malexDesktop.postMessage({ type: 'pairFailed', payload: { status: status || 0 } });
              }
            } catch (e) {}
          }
          try {
            if (!window.malexDesktop || typeof window.malexDesktop.post !== 'function') {
              postPairFailed(0);
              return;
            }
            var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
            var timedOut = false;
            var timer = setTimeout(function() {
              timedOut = true;
              try { if (controller) { controller.abort(); } } catch (e) {}
              postPairFailed(0);
            }, 8000);
            var options = {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(\(bodyJSON))
            };
            if (controller) { options.signal = controller.signal; }
            fetch('/api/desktop/pair', options).then(function(response) {
              return response.json().then(function(payload) {
                return { ok: response.ok, status: response.status, payload: payload };
              }).catch(function() {
                return { ok: false, status: response.status, payload: {} };
              });
            }).then(function(result) {
              clearTimeout(timer);
              if (timedOut) { return; }
              var session = result && result.payload ? result.payload.session : null;
              if (result && result.ok && session && session.accessToken) {
                window.malexDesktop.post('pairResult', result.payload);
              } else {
                postPairFailed(result ? result.status : 0);
              }
            }).catch(function() {
              clearTimeout(timer);
              if (!timedOut) { postPairFailed(0); }
            });
          } catch (e) {
            postPairFailed(0);
          }
        })();
        """
    }

    /// Backgrounds the page so journal/mutations flush, live clocks pause, and wake locks release.
    public static func visibilityScript(hidden: Bool, hibernating: Bool) -> String {
        let hiddenLiteral = hidden ? "true" : "false"
        let hibernatingLiteral = hibernating ? "true" : "false"
        let bgLiteral = hidden ? "1" : "0"
        return """
        (function() {
          try {
            document.documentElement.dataset.malexBg = '\(bgLiteral)';
            window.dispatchEvent(new CustomEvent('malex-desktop', { detail: { name: 'visibility', payload: { hidden: \(hiddenLiteral), hibernating: \(hibernatingLiteral) } } }));
          } catch (e) {}
        })();
        """
    }

    public static func desktopEventScript(name: String, payloadJSON: String) -> String {
        let nameLiteral = jsonString(name)
        let payload = payloadJSON.trimmingCharacters(in: .whitespacesAndNewlines)
        let payloadExpr = payload.isEmpty ? "{}" : payload
        return """
        (function() {
          try {
            var payload = \(payloadExpr);
            window.dispatchEvent(new CustomEvent('malex-desktop', { detail: { name: \(nameLiteral), payload: payload } }));
          } catch (e) {}
        })();
        """
    }

    /// Attempts zero-reload Next.js App Router navigation via window.__malexosNavigate(path).
    public static func spaNavigateScript(path: String) -> String {
        let normalized = path.hasPrefix("/") ? path : "/\(path)"
        let literal = jsonString(normalized)
        return """
        (function() {
          try {
            if (typeof window.__malexosNavigate === 'function') {
              return Boolean(window.__malexosNavigate(\(literal)));
            }
            window.dispatchEvent(new CustomEvent('malex-desktop', { detail: { name: 'navigate', payload: { path: \(literal) } } }));
            return false;
          } catch (e) {
            return false;
          }
        })();
        """
    }

    public static func isEligiblePairingPath(_ path: String) -> Bool {
        let trimmed = path.trimmingCharacters(in: .whitespacesAndNewlines)
        let normalized: String
        if trimmed.isEmpty || trimmed == "/" {
            normalized = "/"
        } else if trimmed.hasSuffix("/") && trimmed.count > 1 {
            normalized = String(trimmed.dropLast())
        } else {
            normalized = trimmed
        }
        if normalized == "/login" || normalized.hasPrefix("/login/") { return false }
        if normalized == "/privacy" || normalized.hasPrefix("/privacy/") { return false }
        return true
    }

    private static func jsonString(_ value: String) -> String {
        if let data = try? JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]),
           let encoded = String(data: data, encoding: .utf8) {
            return encoded
        }
        return "\"\""
    }

    private static func jsonStringArray(_ values: [String]) -> String {
        if let data = try? JSONSerialization.data(withJSONObject: values, options: []),
           let encoded = String(data: data, encoding: .utf8) {
            return encoded
        }
        return "[]"
    }
}

public struct DesktopBridgeMessage {
    public let type: String
    public let payload: [String: Any]

    public init?(body: Any) {
        guard let dict = body as? [String: Any] else { return nil }
        guard let type = dict["type"] as? String, !type.isEmpty else { return nil }
        self.type = type
        if let payload = dict["payload"] as? [String: Any] {
            self.payload = payload
        } else {
            self.payload = [:]
        }
    }
}
