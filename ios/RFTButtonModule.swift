import Foundation
import React
import AVFoundation
import MediaPlayer
import CoreBluetooth

// ─────────────────────────────────────────────────────────────────────────────
// BLE SIG Immediate Alert Service (IAS) — standard UUIDs, no guessing needed.
//   Service:        0x1802  (Immediate Alert)
//   Characteristic: 0x2A06  (Alert Level)
//     Value 0x00 = No Alert
//     Value 0x01 = Mild Alert  → low-level (assistance)
//     Value 0x02 = High Alert  → high-level (crisis)
// ─────────────────────────────────────────────────────────────────────────────
// RFT custom service (firmware updated 2026-05-07)
private let RFT_SERVICE_UUID     = CBUUID(string: "73651000-6967-6f6c-6f6e-686365544652")
private let RFT_BUTTON_CHAR_UUID = CBUUID(string: "73651001-6967-6f6c-6f6e-686365544652")
// ─────────────────────────────────────────────────────────────────────────────

@objc(RFTButtonModule)
class RFTButtonModule: RCTEventEmitter {

    // Shared singleton so RFTScanModule can call startBLEScan/stopBLEScan
    @objc static var shared: RFTButtonModule?

    // MARK: - State

    private var hasListeners = false
    private var pendingPress = false

    // Sensyne (Classic BT HID via volume) state
    private var savedVolume: Float = 0.5
    private var volumeView: MPVolumeView?
    private var volumeSlider: UISlider?
    private var isPaired = false
    private var inactivityTimer: Timer?

    // BLE state
    private var centralManager: CBCentralManager?
    private var connectedPeripheral: CBPeripheral?
    private var isScanning = false
    private var isBLEConnected = false
    // Peripherals found during a scan — held until user picks one to connect
    private var discoveredPeripherals: [String: CBPeripheral] = [:]
    // IAS Alert Level char (0x2A06 on 0x1802) — writable, used to send 0x00 after press
    private var iasAlertChar: CBCharacteristic?
    // Battery level (0–100) from Battery Service 0x180F / 0x2A19, nil if not yet read
    private var bleBatteryLevel: Int? = nil

    // MARK: - Init

    override init() {
        super.init()
        RFTButtonModule.shared = self
        print("[RFT] ✅ RFTButtonModule init — shared singleton set")
        setupVolumeObserver()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
            self?.setupHiddenVolumeView()
        }
    }

    deinit {
        inactivityTimer?.invalidate()
        stopBLEScan()
        if let p = connectedPeripheral { centralManager?.cancelPeripheralConnection(p) }
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
        AVAudioSession.sharedInstance().removeObserver(self, forKeyPath: "outputVolume")
        volumeView?.removeFromSuperview()
    }

    // MARK: - Sensyne: Hidden MPVolumeView (suppresses HUD + resets volume)

    private func setupHiddenVolumeView() {
        guard let window = UIApplication.shared.windows.first else {
            print("[RFT] ⚠️ No window for MPVolumeView")
            return
        }
        let vv = MPVolumeView(frame: CGRect(x: -200, y: -200, width: 100, height: 100))
        vv.alpha = 0.001
        window.addSubview(vv)
        volumeView = vv
        volumeSlider = vv.subviews.compactMap { $0 as? UISlider }.first
        print("[RFT] ✅ MPVolumeView installed, slider found: \(volumeSlider != nil)")
    }

    // MARK: - Sensyne: Volume Observer

    private func setupVolumeObserver() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try session.setActive(true)
        } catch {
            print("[RFT] ❌ AVAudioSession error: \(error)")
        }
        savedVolume = session.outputVolume
        session.addObserver(self, forKeyPath: "outputVolume", options: [.new, .old], context: nil)
        print("[RFT] KVO observer registered (Sensyne volume-button mode)")
    }

    override func observeValue(
        forKeyPath keyPath: String?,
        of object: Any?,
        change: [NSKeyValueChangeKey: Any]?,
        context: UnsafeMutableRawPointer?
    ) {
        guard keyPath == "outputVolume",
              let newVol = change?[.newKey] as? Float,
              let oldVol = change?[.oldKey] as? Float else { return }

        guard newVol > oldVol else {
            savedVolume = newVol
            return
        }

        print("[RFT] 🔴 Sensyne button press detected — resetting volume to \(savedVolume)")
        let target = savedVolume
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { [weak self] in
            self?.volumeSlider?.value = target
        }

        markSensynePaired()
        fireButtonPress(source: "sensyne", alertLevel: nil)
    }

    // MARK: - Sensyne: Pairing state (inferred from activity, 30s inactivity timer)

    private func markSensynePaired() {
        inactivityTimer?.invalidate()
        if !isPaired {
            isPaired = true
            print("[RFT] ✅ Sensyne — marked paired")
            if hasListeners {
                sendEvent(withName: "onRFTPairedChanged", body: ["paired": true, "source": "sensyne"])
            }
        }
        inactivityTimer = Timer.scheduledTimer(withTimeInterval: 30.0, repeats: false) { [weak self] _ in
            guard let self = self else { return }
            self.isPaired = false
            print("[RFT] ⏱ Sensyne inactivity timeout — unpaired")
            if self.hasListeners {
                self.sendEvent(withName: "onRFTPairedChanged", body: ["paired": false, "source": "sensyne"])
            }
        }
    }

    // MARK: - BLE: JS-callable scan controls

    func startBLEScan() {
        print("[RFT-BLE] 📡 startBLEScan called — centralManager exists: \(centralManager != nil)")
        if centralManager == nil {
            print("[RFT-BLE] Creating CBCentralManager…")
            centralManager = CBCentralManager(delegate: self, queue: nil, options: [
                CBCentralManagerOptionRestoreIdentifierKey: "com.mantle.rft"
            ])
        } else {
            print("[RFT-BLE] CBCentralManager already exists, state: \(stateDescription(centralManager!.state))")
            beginScanningIfReady()
        }
    }

    func stopBLEScan() {
        print("[RFT-BLE] 🛑 stopBLEScan called — isScanning: \(isScanning)")
        guard isScanning else {
            print("[RFT-BLE] Not scanning, nothing to stop")
            return
        }
        centralManager?.stopScan()
        isScanning = false
        print("[RFT-BLE] 🛑 Scan stopped")
    }

    func disconnectBLE() {
        print("[RFT-BLE] 🔌 disconnectBLE called — cancelling connection and clearing peripheral")
        stopBLEScan()
        if let p = connectedPeripheral {
            centralManager?.cancelPeripheralConnection(p)
        }
        // Nil out peripheral so didDisconnectPeripheral does NOT auto-reconnect
        connectedPeripheral = nil
        isBLEConnected = false
        bleBatteryLevel = nil
    }

    func getBLEStatus() {
        guard hasListeners else { return }
        if isBLEConnected, let p = connectedPeripheral {
            var body: [String: Any] = [
                "paired": true,
                "source": "ble",
                "scanning": false,
                "device": ["name": p.name ?? "RFT Device", "id": p.identifier.uuidString],
            ]
            if let batt = bleBatteryLevel { body["battery"] = batt }
            sendEvent(withName: "onRFTPairedChanged", body: body)
        } else {
            sendEvent(withName: "onRFTPairedChanged", body: [
                "paired": false, "source": "ble", "scanning": false,
            ])
        }
    }

    func connectToPeripheral(id: String) {
        guard let peripheral = discoveredPeripherals[id] else {
            print("[RFT-BLE] ⚠️ connectToPeripheral: no discovered peripheral with id \(id)")
            return
        }
        print("[RFT-BLE] 🔗 User selected — connecting to \"\(peripheral.name ?? id)\"…")
        centralManager?.stopScan()
        isScanning = false
        connectedPeripheral = peripheral
        peripheral.delegate = self
        centralManager?.connect(peripheral, options: nil)
        discoveredPeripherals.removeAll()
    }

    private func beginScanningIfReady() {
        let state = centralManager?.state
        print("[RFT-BLE] beginScanningIfReady — state: \(stateDescription(state)), isScanning: \(isScanning)")
        guard state == .poweredOn else {
            print("[RFT-BLE] ⚠️ Not scanning — Bluetooth state is \(stateDescription(state)). Is Bluetooth on?")
            return
        }
        guard !isScanning else {
            print("[RFT-BLE] Already scanning, skipping")
            return
        }
        isScanning = true

        // Scan for ALL peripherals (nil = no service filter) so we can see every nearby
        // BLE device in the logs. Many devices don't include service UUIDs in their
        // advertisement packet, so filtering by RFT_SERVICE_UUID would miss them.
        print("[RFT-BLE] 🔍 Scanning ALL nearby BLE devices (no service filter) — target service: \(RFT_SERVICE_UUID)")
        centralManager?.scanForPeripherals(withServices: nil, options: [
            CBCentralManagerScanOptionAllowDuplicatesKey: false
        ])

        if hasListeners {
            sendEvent(withName: "onRFTPairedChanged", body: [
                "paired": false, "source": "ble", "scanning": true
            ])
        }
    }

    // Human-readable CBManagerState for logs
    private func stateDescription(_ state: CBManagerState?) -> String {
        switch state {
        case .poweredOn:      return "poweredOn ✅"
        case .poweredOff:     return "poweredOff ❌"
        case .unauthorized:   return "unauthorized ❌ (check Info.plist NSBluetoothAlwaysUsageDescription)"
        case .unsupported:    return "unsupported ❌"
        case .resetting:      return "resetting ⏳"
        case .unknown:        return "unknown ⏳"
        case .none:           return "nil"
        @unknown default:     return "unknown(\(String(describing: state?.rawValue)))"
        }
    }

    // MARK: - Shared press emitter

    private func fireButtonPress(source: String, alertLevel: Int?) {
        var body: [String: Any] = ["source": source]
        if let level = alertLevel { body["alertLevel"] = level }

        guard hasListeners else {
            pendingPress = true
            return
        }
        sendEvent(withName: "onRFTButtonPress", body: body)
    }

    // MARK: - RCTEventEmitter

    override func startObserving() {
        hasListeners = true
        sendEvent(withName: "onRFTPairedChanged", body: ["paired": isPaired, "source": "sensyne"])
        // Always re-emit current BLE state so screens that (re-)mount get the live status immediately.
        // If connected: send paired=true with device info (and battery if known).
        // If not connected: send paired=false so the screen knows right away — no "Checking…" limbo.
        if isBLEConnected, let p = connectedPeripheral {
            var body: [String: Any] = [
                "paired": true,
                "source": "ble",
                "scanning": false,
                "device": ["name": p.name ?? "RFT Device", "id": p.identifier.uuidString],
            ]
            if let batt = bleBatteryLevel { body["battery"] = batt }
            sendEvent(withName: "onRFTPairedChanged", body: body)
        } else {
            // Not currently connected — tell JS so it can show "Not in range" immediately
            sendEvent(withName: "onRFTPairedChanged", body: [
                "paired": false,
                "source": "ble",
                "scanning": false,
            ])
        }
        if pendingPress {
            pendingPress = false
            sendEvent(withName: "onRFTButtonPress", body: ["source": "unknown"])
        }
    }

    override func stopObserving() {
        hasListeners = false
    }

    @objc override func supportedEvents() -> [String]! {
        return ["onRFTButtonPress", "onRFTPairedChanged"]
    }

    @objc override static func requiresMainQueueSetup() -> Bool { return true }
}

// MARK: - CBCentralManagerDelegate

extension RFTButtonModule: CBCentralManagerDelegate {

    func centralManagerDidUpdateState(_ central: CBCentralManager) {
        print("[RFT-BLE] ⚡️ State changed → \(stateDescription(central.state))")
        if central.state == .poweredOn {
            print("[RFT-BLE] Bluetooth ready — will attempt scan")
            beginScanningIfReady()
        } else {
            isScanning = false
            print("[RFT-BLE] ⚠️ Bluetooth not ready — scan aborted")
        }
    }

    func centralManager(_ central: CBCentralManager,
                        didDiscover peripheral: CBPeripheral,
                        advertisementData: [String: Any],
                        rssi RSSI: NSNumber) {
        let name = peripheral.name ?? "(no name)"
        let id   = peripheral.identifier.uuidString

        let advServices = (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID])?.map { $0.uuidString } ?? []
        let isConnectable = advertisementData[CBAdvertisementDataIsConnectable] as? Bool ?? false

        // Only care about devices whose name starts with "HA_PDT"
        guard name.hasPrefix("HA_PDT") else {
            return
        }

        print("[RFT-BLE] 🎯 Found RFT device: \"\(name)\" id=\(id) rssi=\(RSSI) connectable=\(isConnectable)")
        print("[RFT-BLE]    Advertised services: \(advServices.isEmpty ? "(none)" : advServices.joined(separator: ", "))")

        // Hold the peripheral so the user can trigger connectToPeripheral(id:) from JS
        discoveredPeripherals[id] = peripheral

        // Surface to UI — user must tap Connect; no auto-connect here
        if hasListeners {
            sendEvent(withName: "onRFTPairedChanged", body: [
                "paired": false,
                "source": "ble",
                "scanning": true,
                "discovered": ["name": name, "id": id]
            ])
        }
    }

    func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        let name = peripheral.name ?? "Unknown"
        print("[RFT-BLE] ✅ Connected: \(name)")
        isBLEConnected = true
        if hasListeners {
            sendEvent(withName: "onRFTPairedChanged", body: [
                "paired": true,
                "source": "ble",
                "scanning": false,
                "device": ["name": name, "id": peripheral.identifier.uuidString]
            ])
        }
        // nil = discover ALL services so we can see exactly what the device exposes
        peripheral.discoverServices(nil)
    }

    func centralManager(_ central: CBCentralManager,
                        didDisconnectPeripheral peripheral: CBPeripheral,
                        error: Error?) {
        let name = peripheral.name ?? peripheral.identifier.uuidString
        print("[RFT-BLE] 🔌 Disconnected: \(name) — \(error?.localizedDescription ?? "device-initiated")")
        isBLEConnected = false
        // Button press is handled via notify — do NOT fire again here.

        if hasListeners {
            sendEvent(withName: "onRFTPairedChanged", body: [
                "paired": false,
                "source": "ble",
                "scanning": false
            ])
        }

        // Only auto-reconnect if this wasn't a user-initiated unpair.
        // disconnectBLE() nils out connectedPeripheral before cancelling,
        // so if it's nil here the user unpaired intentionally — don't reconnect.
        guard connectedPeripheral != nil else {
            print("[RFT-BLE] 🚫 connectedPeripheral is nil — user unpaired, not reconnecting")
            return
        }

        print("[RFT-BLE] 🔄 Reconnecting to \(name)…")
        centralManager?.connect(peripheral, options: nil)
    }

    func centralManager(_ central: CBCentralManager,
                        didFailToConnect peripheral: CBPeripheral,
                        error: Error?) {
        print("[RFT-BLE] ⚠️ Failed to connect: \(error?.localizedDescription ?? "unknown")")
        guard connectedPeripheral != nil else {
            print("[RFT-BLE] 🚫 User unpaired — not retrying")
            return
        }
        print("[RFT-BLE] 🔄 Retrying connection…")
        centralManager?.connect(peripheral, options: nil)
    }

    // State restoration — called if app was relaunched by iOS to restore a BLE session
    func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        if let peripherals = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral] {
            for p in peripherals {
                p.delegate = self
                connectedPeripheral = p
                print("[RFT-BLE] ♻️ Restored peripheral: \(p.name ?? p.identifier.uuidString)")
            }
        }
    }
}

// MARK: - CBPeripheralDelegate

extension RFTButtonModule: CBPeripheralDelegate {

    func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: Error?) {
        if let error = error {
            print("[RFT-BLE] ⚠️ Service discovery error: \(error.localizedDescription)")
            return
        }
        let services = peripheral.services ?? []
        print("[RFT-BLE] 📋 Services on \"\(peripheral.name ?? "device")\" (\(services.count) total):")
        for service in services {
            let isTarget = service.uuid == RFT_SERVICE_UUID
            print("[RFT-BLE]    • \(service.uuid.uuidString)\(isTarget ? " ← TARGET" : "")")
        }

        // Discover characteristics for the RFT custom service (button notify),
        // IAS service 0x1802 (0x2A06 alert char, writable — send 0x00 back after press),
        // and Battery service 0x180F (0x2A19 battery level, notify).
        let iasUUID     = CBUUID(string: "1802")
        let batteryUUID = CBUUID(string: "180F")
        for service in services where service.uuid == RFT_SERVICE_UUID || service.uuid == iasUUID || service.uuid == batteryUUID {
            print("[RFT-BLE] ✅ Discovering characteristics for \(service.uuid.uuidString)")
            peripheral.discoverCharacteristics(nil, for: service)
        }
        if !services.contains(where: { $0.uuid == RFT_SERVICE_UUID }) {
            print("[RFT-BLE] ⚠️ Target service \(RFT_SERVICE_UUID) NOT found")
        }
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didDiscoverCharacteristicsFor service: CBService,
                    error: Error?) {
        if let error = error {
            print("[RFT-BLE] ⚠️ Characteristic discovery error for \(service.uuid): \(error.localizedDescription)")
            return
        }
        let chars = service.characteristics ?? []
        let isTargetService = service.uuid == RFT_SERVICE_UUID
        print("[RFT-BLE] 📋 Characteristics for \(service.uuid.uuidString)\(isTargetService ? " (TARGET SERVICE)" : "") — \(chars.count) found:")

        for char in chars {
            let props = char.properties
            var propList: [String] = []
            if props.contains(.read)               { propList.append("read") }
            if props.contains(.write)              { propList.append("write") }
            if props.contains(.writeWithoutResponse){ propList.append("writeNoResp") }
            if props.contains(.notify)             { propList.append("notify") }
            if props.contains(.indicate)           { propList.append("indicate") }
            let isTargetChar = char.uuid == RFT_BUTTON_CHAR_UUID
            print("[RFT-BLE]    • \(char.uuid.uuidString) [\(propList.joined(separator: ", "))]\(isTargetChar ? " ← TARGET CHAR" : "")")

            // RFT button characteristic — subscribe for press notifications
            if isTargetChar && (props.contains(.notify) || props.contains(.indicate)) {
                peripheral.setNotifyValue(true, for: char)
                print("[RFT-BLE] 🔔 Subscribed to RFT button characteristic")
            }

            // IAS Alert Level 0x2A06 — store reference so we can write 0x00 back after press
            if char.uuid == CBUUID(string: "2A06") {
                iasAlertChar = char
                print("[RFT-BLE] 💾 Stored IAS alert char (0x2A06) for post-press clear")
            }

            // Battery Level 0x2A19 — subscribe for notifications and do an initial read
            if char.uuid == CBUUID(string: "2A19") {
                print("[RFT-BLE] 🔋 Found Battery Level char (0x2A19)")
                if props.contains(.read) { peripheral.readValue(for: char) }
                if props.contains(.notify) || props.contains(.indicate) {
                    peripheral.setNotifyValue(true, for: char)
                    print("[RFT-BLE] 🔋 Subscribed to battery level notifications")
                }
            }
        }

        if chars.isEmpty {
            print("[RFT-BLE] ⚠️ No characteristics found for service \(service.uuid.uuidString)")
        }
    }

    // Called when setNotifyValue completes
    func peripheral(_ peripheral: CBPeripheral,
                    didUpdateNotificationStateFor characteristic: CBCharacteristic,
                    error: Error?) {
        if let error = error {
            print("[RFT-BLE] ⚠️ Notify subscription failed for \(characteristic.uuid): \(error.localizedDescription)")
        } else {
            print("[RFT-BLE] ✅ Notify subscription confirmed for \(characteristic.uuid) — isNotifying: \(characteristic.isNotifying)")
        }
    }

    func peripheral(_ peripheral: CBPeripheral,
                    didUpdateValueFor characteristic: CBCharacteristic,
                    error: Error?) {
        guard error == nil else {
            print("[RFT-BLE] ⚠️ Characteristic update error: \(error!.localizedDescription)")
            return
        }

        // Log raw bytes so we can see exactly what the button is sending
        let rawBytes = characteristic.value.map { data in
            data.map { String(format: "0x%02X", $0) }.joined(separator: " ")
        } ?? "(nil)"
        let byteCount = characteristic.value?.count ?? 0
        print("[RFT-BLE] 📥 Data received — char: \(characteristic.uuid) | bytes(\(byteCount)): \(rawBytes)")

        // Battery Level (0x2A19) — single byte, 0–100%
        if characteristic.uuid == CBUUID(string: "2A19") {
            if let data = characteristic.value, let byte = data.first {
                let level = Int(byte)
                bleBatteryLevel = level
                print("[RFT-BLE] 🔋 Battery level: \(level)%")
                if hasListeners {
                    sendEvent(withName: "onRFTPairedChanged", body: [
                        "source": "ble",
                        "battery": level,
                    ])
                }
            }
            return
        }

        var alertLevel: Int? = nil
        if let data = characteristic.value, !data.isEmpty {
            // Byte array is sent in reverse — read the last byte as alert level
            let reversed = Data(data.reversed())
            let alertByte = Int(reversed[0])
            print("[RFT-BLE]    Reversed bytes: \(reversed.map { String(format: "0x%02X", $0) }.joined(separator: " "))")
            alertLevel = alertByte
            let levelLabel: String
            switch alertByte {
            case 0:  levelLabel = "0 = No Alert"
            case 1:  levelLabel = "1 = Mild / Assistance"
            case 2:  levelLabel = "2 = High / Crisis"
            default: levelLabel = "\(alertByte) = Unknown"
            }
            print("[RFT-BLE] 🚨 Button press — alertLevel: \(levelLabel)")
        } else {
            print("[RFT-BLE] ⚠️ Button press received but value is empty")
        }

        print("[RFT-BLE] 🔁 Firing to JS — source: ble, alertLevel: \(alertLevel.map { String($0) } ?? "nil")")
        fireButtonPress(source: "ble", alertLevel: alertLevel)

        // Write 0x00 to the IAS Alert Level char (0x2A06) 2 seconds after press to clear the incident.
        // We write to 0x2A06 (writable) not to the RFT notify char (read-only from phone's side).
        let peripheral = self.connectedPeripheral
        let iasChar = self.iasAlertChar
        DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { [weak self] in
            guard self != nil, let peripheral = peripheral, let iasChar = iasChar else {
                print("[RFT-BLE] ⚠️ Cannot send 0x00 — peripheral or IAS char not available")
                return
            }
            let writeType: CBCharacteristicWriteType = iasChar.properties.contains(.writeWithoutResponse) ? .withoutResponse : .withResponse
            peripheral.writeValue(Data([0x00]), for: iasChar, type: writeType)
            print("[RFT-BLE] ✍️ Wrote 0x00 (No Alert) to 0x2A06 — incident cleared")
        }
    }
}
