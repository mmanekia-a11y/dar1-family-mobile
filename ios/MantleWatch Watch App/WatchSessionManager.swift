/**
 * WatchSessionManager
 *
 * Watch-side WatchConnectivity singleton. Sends commands to the iPhone
 * and receives live incident state updates back.
 *
 * Commands it can send to the phone:
 *   triggerSOS, urgentHelp, safeModeOn, safeModeOff, checkIn, cancelSOS
 *
 * State it receives from the phone:
 *   status, responderName, responderETA, incidentType, safeModeActive,
 *   fallThreshold, audioThreshold (optional threshold overrides)
 *
 * Persistence:
 *   Incident state and history are backed to UserDefaults so the last-known
 *   state is restored if the watch app is killed and relaunched mid-incident.
 */

import Foundation
import WatchConnectivity
import Combine

// MARK: - Incident history record

struct IncidentRecord: Codable, Identifiable {
    let id: UUID
    let type: String
    let responderName: String
    let resolvedAt: Date
}

// MARK: - WatchSessionManager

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
    @Published var safeScore: Int = -1                  // -1 = unknown / not yet received

    /// True when the last outbound message was queued (phone not reachable at send time).
    /// Used by HomeView to show the queued-delivery banner.
    @Published var lastDeliveryQueued: Bool = false

    /// Resolved incidents from this session and prior sessions (most-recent first, capped at 10).
    @Published var incidentHistory: [IncidentRecord] = []

    // MARK: - UserDefaults keys

    private enum UDKey {
        static let incidentStatus  = "mantle.watch.incidentStatus"
        static let responderName   = "mantle.watch.responderName"
        static let responderETA    = "mantle.watch.responderETA"
        static let incidentType    = "mantle.watch.incidentType"
        static let safeModeActive  = "mantle.watch.safeModeActive"
        static let incidentHistory = "mantle.watch.incidentHistory"
    }

    // MARK: - Setup

    /// Messages queued before activation completes — flushed in activationDidCompleteWith.
    private var pendingMessages: [[String: Any]] = []

    private override init() {
        super.init()
        restoreFromDefaults()
    }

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

    /// Cancel a previously sent SOS (false alarm).
    func cancelSOS() {
        send(["action": "cancelSOS"])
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
            lastDeliveryQueued = false
            WCSession.default.sendMessage(message, replyHandler: { reply in
                print("[WatchSessionManager] Phone acknowledged: \(reply)")
            }, errorHandler: { [weak self] error in
                print("[WatchSessionManager] Send error, falling back to transferUserInfo: \(error.localizedDescription)")
                Task { @MainActor [weak self] in
                    self?.lastDeliveryQueued = true
                }
                WCSession.default.transferUserInfo(message)
            })
        } else {
            // Phone not reachable — guaranteed queued delivery
            print("[WatchSessionManager] Phone not reachable, using transferUserInfo")
            lastDeliveryQueued = true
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
        let previousStatus = incidentStatus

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
        if let score = info["safeScore"] as? Int {
            safeScore = score
        }

        // Optional threshold overrides pushed from the phone
        if let fallThreshold = info["fallThreshold"] as? Double {
            WatchSafeModeManager.shared.fallAccelThreshold = fallThreshold
        }
        if let audioThreshold = info["audioThreshold"] as? Float {
            WatchSafeModeManager.shared.audioAmplitudeThreshold = audioThreshold
        }

        archiveIncidentIfNeeded(previousStatus: previousStatus)
        persistToDefaults()
    }

    // MARK: - Incident history

    /// When an incident transitions from active → resolved/empty, record it.
    private func archiveIncidentIfNeeded(previousStatus: String) {
        guard previousStatus == "active",
              incidentStatus == "resolved" || incidentStatus == "" else { return }

        let record = IncidentRecord(
            id: UUID(),
            type: incidentType.isEmpty ? "Unknown" : incidentType,
            responderName: responderName,
            resolvedAt: Date()
        )
        var history = incidentHistory
        history.insert(record, at: 0)
        if history.count > 10 { history = Array(history.prefix(10)) }
        incidentHistory = history

        if let data = try? JSONEncoder().encode(history) {
            UserDefaults.standard.set(data, forKey: UDKey.incidentHistory)
        }
    }

    // MARK: - UserDefaults persistence

    private func restoreFromDefaults() {
        let ud = UserDefaults.standard
        incidentStatus    = ud.string(forKey: UDKey.incidentStatus)  ?? ""
        responderName     = ud.string(forKey: UDKey.responderName)   ?? ""
        responderETA      = ud.string(forKey: UDKey.responderETA)    ?? ""
        incidentType      = ud.string(forKey: UDKey.incidentType)    ?? ""
        phoneSafeModeActive = ud.bool(forKey: UDKey.safeModeActive)

        if let data = ud.data(forKey: UDKey.incidentHistory),
           let records = try? JSONDecoder().decode([IncidentRecord].self, from: data) {
            incidentHistory = records
        }
        print("[WatchSessionManager] Restored state from UserDefaults — status: '\(incidentStatus)'")
    }

    private func persistToDefaults() {
        let ud = UserDefaults.standard
        ud.set(incidentStatus,      forKey: UDKey.incidentStatus)
        ud.set(responderName,       forKey: UDKey.responderName)
        ud.set(responderETA,        forKey: UDKey.responderETA)
        ud.set(incidentType,        forKey: UDKey.incidentType)
        ud.set(phoneSafeModeActive, forKey: UDKey.safeModeActive)
    }

    // MARK: - Safe mode resync

    /// When reachability restores, push the current watch safe mode state to the phone
    /// so any toggle that was sent via transferUserInfo while offline is confirmed in real-time.
    private func resyncSafeModeIfNeeded() {
        let isWatchSafeModeActive = WatchSafeModeManager.shared.isActive
        let action = isWatchSafeModeActive ? "safeModeOn" : "safeModeOff"
        print("[WatchSessionManager] Reachability restored — resyncing safe mode state: \(action)")
        deliver(["action": action, "resync": true])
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
            let wasReachable = isReachable
            isReachable = session.isReachable
            // When the phone comes back online, resync safe mode so any
            // queued toggle is confirmed with the current real-time state.
            if !wasReachable && session.isReachable {
                resyncSafeModeIfNeeded()
            }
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
