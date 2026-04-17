/**
 * WatchSessionManager
 *
 * Watch-side WatchConnectivity singleton. Sends commands to the iPhone
 * and receives live incident state updates back.
 *
 * Commands it can send to the phone:
 *   triggerSOS, urgentHelp, safeModeOn, safeModeOff, checkIn
 *
 * State it receives from the phone:
 *   status, responderName, responderETA, incidentType, safeModeActive
 */

import Foundation
import WatchConnectivity
import Combine

@MainActor
final class WatchSessionManager: NSObject, ObservableObject {

    static let shared = WatchSessionManager()

    // MARK: - Published state (drives SwiftUI)

    @Published var isReachable: Bool = false
    @Published var isSessionActivated: Bool = false
    @Published var incidentStatus: String = ""          // "active" | "resolved" | ""
    @Published var responderName: String = ""
    @Published var responderETA: String = ""
    @Published var incidentType: String = ""
    @Published var phoneSafeModeActive: Bool = false    // what the phone thinks safe mode is

    // MARK: - Setup

    /// Messages queued before activation completes — flushed in activationDidCompleteWith.
    private var pendingMessages: [[String: Any]] = []

    private override init() { super.init() }

    func activate() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    // MARK: - Send commands to phone

    func triggerSOS() {
        send(["action": "triggerSOS"])
    }

    func triggerUrgentHelp() {
        send(["action": "urgentHelp"])
    }

    func activateSafeMode() {
        send(["action": "safeModeOn"])
    }

    func deactivateSafeMode() {
        send(["action": "safeModeOff"])
    }

    func sendCheckIn() {
        send(["action": "checkIn"])
    }

    // MARK: - Private helpers

    private func send(_ message: [String: Any]) {
        guard WCSession.default.activationState == .activated else {
            // Session still activating — queue and flush once ready
            print("[WatchSessionManager] Queuing message until activation: \(message)")
            pendingMessages.append(message)
            return
        }
        deliver(message)
    }

    private func deliver(_ message: [String: Any]) {
        if WCSession.default.isReachable {
            // Phone is reachable — real-time delivery with reply
            WCSession.default.sendMessage(message, replyHandler: { reply in
                print("[WatchSessionManager] Phone acknowledged: \(reply)")
            }, errorHandler: { [weak self] error in
                print("[WatchSessionManager] Send error, falling back to transferUserInfo: \(error.localizedDescription)")
                WCSession.default.transferUserInfo(message)
            })
        } else {
            // Phone not reachable — guaranteed queued delivery
            print("[WatchSessionManager] Phone not reachable, using transferUserInfo")
            WCSession.default.transferUserInfo(message)
        }
    }

    private func flushPending() {
        guard !pendingMessages.isEmpty else { return }
        print("[WatchSessionManager] Flushing \(pendingMessages.count) queued message(s)")
        let toSend = pendingMessages
        pendingMessages.removeAll()
        toSend.forEach { deliver($0) }
    }

    private func applyUpdate(_ info: [String: Any]) {
        if let status = info["status"] as? String {
            incidentStatus = status
        }
        if let name = info["responderName"] as? String {
            responderName = name
        }
        if let eta = info["responderETA"] as? String {
            responderETA = eta
        }
        if let type = info["incidentType"] as? String {
            incidentType = type
        }
        if let active = info["safeModeActive"] as? Bool {
            phoneSafeModeActive = active
        }
    }
}

// MARK: - WCSessionDelegate

extension WatchSessionManager: WCSessionDelegate {

    nonisolated func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        if let error = error {
            print("[WatchSessionManager] Activation error: \(error.localizedDescription)")
            return
        }
        Task { @MainActor in
            isReachable = session.isReachable
            isSessionActivated = activationState == .activated
            if activationState == .activated {
                flushPending()
            }
        }
    }

    nonisolated func sessionReachabilityDidChange(_ session: WCSession) {
        Task { @MainActor in
            isReachable = session.isReachable
        }
    }

    // Receive queued incident updates from phone
    nonisolated func session(
        _ session: WCSession,
        didReceiveUserInfo userInfo: [String: Any]
    ) {
        Task { @MainActor in
            applyUpdate(userInfo)
        }
    }

    // Receive real-time updates from phone
    nonisolated func session(
        _ session: WCSession,
        didReceiveMessage message: [String: Any]
    ) {
        Task { @MainActor in
            applyUpdate(message)
        }
    }
}
