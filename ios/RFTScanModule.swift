import Foundation
import React

/// Plain RCTBridgeModule (not an EventEmitter) that exposes scan/disconnect controls
/// to JS. New Architecture strips methods off EventEmitter subclasses, so we keep
/// these here and call through to RFTButtonModule.shared.
@objc(RFTScanModule)
class RFTScanModule: NSObject, RCTBridgeModule {

    static func moduleName() -> String! { return "RFTScanModule" }

    @objc static func requiresMainQueueSetup() -> Bool { return false }

    @objc func startBLEScan() {
        print("[RFT-Scan] startBLEScan() called from JS")
        guard let module = RFTButtonModule.shared else {
            print("[RFT-Scan] ❌ RFTButtonModule.shared is nil — module not yet initialised")
            return
        }
        print("[RFT-Scan] ✅ Forwarding to RFTButtonModule.shared.startBLEScan()")
        DispatchQueue.main.async { module.startBLEScan() }
    }

    @objc func stopBLEScan() {
        print("[RFT-Scan] stopBLEScan() called from JS")
        guard let module = RFTButtonModule.shared else { return }
        DispatchQueue.main.async { module.stopBLEScan() }
    }

    @objc func disconnectBLE() {
        print("[RFT-Scan] disconnectBLE() called from JS — unpairing")
        guard let module = RFTButtonModule.shared else { return }
        DispatchQueue.main.async { module.disconnectBLE() }
    }

    @objc func getBLEStatus() {
        print("[RFT-Scan] getBLEStatus() called from JS")
        guard let module = RFTButtonModule.shared else { return }
        DispatchQueue.main.async { module.getBLEStatus() }
    }

    @objc func connectToPeripheral(_ id: String) {
        print("[RFT-Scan] connectToPeripheral(\(id)) called from JS")
        guard let module = RFTButtonModule.shared else {
            print("[RFT-Scan] ❌ RFTButtonModule.shared is nil")
            return
        }
        DispatchQueue.main.async { module.connectToPeripheral(id: id) }
    }
}
