/**
 * PhoneSessionManager
 *
 * iPhone-side WatchConnectivity bridge. Receives commands from the Apple Watch
 * and routes them into the existing Mantle emergency flow. Also pushes live
 * incident state back to the watch so the watch UI stays in sync.
 *
 * Commands received from watch:
 *   "triggerSOS"    → posts TriggerSOSEvent (same path as Siri shortcut)
 *   "urgentHelp"    → posts UrgentHelpEvent  (handled by WatchBridgeModule)
 *   "safeModeOn"    → posts SafeModeEvent(true)
 *   "safeModeOff"   → posts SafeModeEvent(false)
 *   "checkIn"       → posts LoneWorkerCheckInEvent
 *
 * Incident state pushed to watch (call sendIncidentUpdate from JS side):
 *   { status, responderETA, responderName, incidentType, safeModeActive }
 */

import Foundation
import WatchConnectivity

// Notification names that the React Native bridge modules listen for
extension Notification.Name {
    static let triggerSOS        = Notification.Name("TriggerSOSEvent")
    static let urgentHelp        = Notification.Name("UrgentHelpEvent")
    static let safeModeChanged   = Notification.Name("SafeModeEvent")
    static let loneWorkerCheckIn = Notification.Name("LoneWorkerCheckInEvent")
    static let cancelSOS         = Notification.Name("CancelSOSEvent")
}

@objc public class PhoneSessionManager: NSObject {

    @objc public static let shared = PhoneSessionManager()

    private override init() {
        super.init()
    }

    // MARK: - Setup

    @objc public func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    // MARK: - Push incident state to watch

    /// Call this from WatchBridgeModule whenever incident state changes in JS.
    @objc public func sendIncidentUpdate(_ payload: [String: Any]) {
        guard WCSession.default.activationState == .activated,
              WCSession.default.isWatchAppInstalled else { return }

        // transferUserInfo queues delivery — survives background/foreground transitions
        WCSession.default.transferUserInfo(payload)
    }

    /// Convenience: update just the safe mode flag shown on the watch face
    @objc public func sendSafeModeState(_ active: Bool) {
        sendIncidentUpdate(["safeModeActive": active])
    }
}

// MARK: - WCSessionDelegate

extension PhoneSessionManager: WCSessionDelegate {

    public func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        if let error = error {
            print("[PhoneSessionManager] Activation error: \(error.localizedDescription)")
        } else {
            print("[PhoneSessionManager] Activated — state: \(activationState.rawValue)")
        }
    }

    public func sessionDidBecomeInactive(_ session: WCSession) {}
    public func sessionDidDeactivate(_ session: WCSession) {
        // Re-activate after handoff to a new Apple Watch
        WCSession.default.activate()
    }

    // Real-time message from watch (watch must be reachable)
    public func session(
        _ session: WCSession,
        didReceiveMessage message: [String: Any],
        replyHandler: @escaping ([String: Any]) -> Void
    ) {
        handleWatchCommand(message)
        replyHandler(["received": true])
    }

    // Fire-and-forget message from watch
    public func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        handleWatchCommand(message)
    }

    // MARK: - Command routing

    private func handleWatchCommand(_ message: [String: Any]) {
        guard let action = message["action"] as? String else { return }

        print("[PhoneSessionManager] Received watch command: \(action)")

        switch action {
        case "triggerSOS":
            // Reuses the same notification path as TriggerSOSIntent (Siri shortcuts)
            NotificationCenter.default.post(name: .triggerSOS, object: nil)

        case "urgentHelp":
            NotificationCenter.default.post(name: .urgentHelp, object: nil)

        case "safeModeOn":
            NotificationCenter.default.post(
                name: .safeModeChanged,
                object: nil,
                userInfo: ["active": true]
            )

        case "safeModeOff":
            NotificationCenter.default.post(
                name: .safeModeChanged,
                object: nil,
                userInfo: ["active": false]
            )

        case "checkIn":
            NotificationCenter.default.post(name: .loneWorkerCheckIn, object: nil)

        case "cancelSOS":
            NotificationCenter.default.post(name: .cancelSOS, object: nil)

        default:
            print("[PhoneSessionManager] Unknown watch command: \(action)")
        }
    }
}
