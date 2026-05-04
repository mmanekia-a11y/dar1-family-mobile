/**
 * WatchBridgeModule
 *
 * React Native event emitter that exposes Apple Watch events to JavaScript.
 *
 * JS usage:
 *   import { NativeEventEmitter, NativeModules } from 'react-native';
 *   const emitter = new NativeEventEmitter(NativeModules.WatchBridgeModule);
 *
 *   emitter.addListener('onUrgentHelp', () => { ... });
 *   emitter.addListener('onSafeModeChanged', ({ active }) => { ... });
 *   emitter.addListener('onWatchCheckIn', () => { ... });
 *
 *   // Push current incident state down to the watch
 *   NativeModules.WatchBridgeModule.sendIncidentUpdate({
 *     status: 'active',
 *     responderName: 'John',
 *     responderETA: '4 min',
 *     incidentType: 'Medical',
 *     safeModeActive: true,
 *   });
 */

import Foundation
import React

@objc(WatchBridgeModule)
class WatchBridgeModule: RCTEventEmitter {

    // MARK: - Supported events

    override func supportedEvents() -> [String]! {
        return [
            "onUrgentHelp",
            "onSafeModeChanged",
            "onWatchCheckIn",
            "onCancelSOS",
        ]
    }

    override static func requiresMainQueueSetup() -> Bool { return false }

    // MARK: - Lifecycle

    override init() {
        super.init()
        registerNotificationObservers()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    // MARK: - JS-callable methods

    /// Push live incident state from JS → Apple Watch
    @objc func sendIncidentUpdate(_ payload: NSDictionary) {
        guard let dict = payload as? [String: Any] else { return }
        PhoneSessionManager.shared.sendIncidentUpdate(dict)
    }

    /// Push safe-mode state from JS → Apple Watch
    @objc func sendSafeModeState(_ active: Bool) {
        PhoneSessionManager.shared.sendSafeModeState(active)
    }

    // MARK: - Notification observers

    private func registerNotificationObservers() {
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleUrgentHelp),
            name: .urgentHelp,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleSafeModeChanged(_:)),
            name: .safeModeChanged,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleCheckIn),
            name: .loneWorkerCheckIn,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleCancelSOS),
            name: .cancelSOS,
            object: nil
        )
    }

    @objc private func handleUrgentHelp() {
        sendEvent(withName: "onUrgentHelp", body: [:])
    }

    @objc private func handleSafeModeChanged(_ notification: Notification) {
        let active = notification.userInfo?["active"] as? Bool ?? false
        sendEvent(withName: "onSafeModeChanged", body: ["active": active])
    }

    @objc private func handleCheckIn() {
        sendEvent(withName: "onWatchCheckIn", body: [:])
    }

    @objc private func handleCancelSOS() {
        sendEvent(withName: "onCancelSOS", body: [:])
    }
}
