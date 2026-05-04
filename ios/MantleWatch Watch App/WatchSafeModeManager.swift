/**
 * WatchSafeModeManager
 *
 * Manages Safe Mode on the Apple Watch. When safe mode is active:
 *
 *   1. WKExtendedRuntimeSession  — keeps the app alive when the screen turns off
 *      so the watch can respond to wrist-raises and motion events instantly.
 *
 *   2. CMMotionManager (accelerometer) — runs continuously in the background,
 *      detects falls and sustained impacts even when the screen is off.
 *
 *   3. AVAudioEngine (microphone) — runs ONLY when the app is foregrounded
 *      (screen on / wrist raised). Monitors ambient sound level; a sudden
 *      loud burst (shout, crash) raises an alert.
 *
 * Note: watchOS does not allow background microphone access for any app.
 * The mic activates on wrist-raise and suspends when the screen turns off.
 * The phone's BackgroundListener continues full-time voice detection on the
 * iPhone side — the watch supplements, not replaces, that coverage.
 *
 * Battery safety:
 *   Safe mode auto-disables when battery drops below 15% to prevent the watch
 *   from going dead during an emergency. A low-battery warning is surfaced
 *   in the UI before the auto-disable threshold is reached (< 25%).
 *
 * Threshold configuration:
 *   fallAccelThreshold and audioAmplitudeThreshold can be pushed from the
 *   iPhone app (via WatchSessionManager.applyUpdate) to allow server-side
 *   or user-preference-driven tuning without an app update.
 */

import Foundation
import WatchKit
import CoreMotion
import AVFoundation
import Combine

@MainActor
final class WatchSafeModeManager: NSObject, ObservableObject {

    static let shared = WatchSafeModeManager()

    // MARK: - Published state

    @Published var isActive: Bool = false
    @Published var micListening: Bool = false
    @Published var lastAlertReason: String = ""

    /// True when the user has explicitly denied microphone access.
    /// SafeModeView surfaces this as a warning row.
    @Published var micPermissionDenied: Bool = false

    /// True when the extended runtime session was rejected due to a missing
    /// entitlement or provisioning profile (error code 8). Motion detection
    /// still runs, but the app will not stay alive when the screen is off.
    @Published var backgroundModeUnavailable: Bool = false

    /// Current watch battery level (0.0–1.0, or -1.0 if unknown).
    @Published var batteryLevel: Float = -1.0

    /// True when battery is below 25% — show a caution in the UI.
    @Published var lowBatteryWarning: Bool = false

    // MARK: - Private

    private var extendedSession: WKExtendedRuntimeSession?
    private let motionManager = CMMotionManager()
    private var audioEngine: AVAudioEngine?
    private var motionQueue = OperationQueue()

    // Thresholds — settable externally (by WatchSessionManager when the phone
    // pushes updates) so they can be tuned without an app release.
    var fallAccelThreshold: Double = 2.5          // g-force
    var audioAmplitudeThreshold: Float = 0.30    // 0–1 peak amplitude

    // Cooldown — prevents alert spam across consecutive audio buffers
    private let alertCooldownSeconds: TimeInterval = 5.0
    private var lastAlertAt: Date = .distantPast

    // Battery thresholds
    private let lowBatteryWarnLevel: Float = 0.25
    private let autoDisableBatteryLevel: Float = 0.15

    private override init() {
        super.init()
        setupBatteryMonitoring()
    }

    // MARK: - Safe Mode On/Off

    func enable() {
        guard !isActive else { return }
        isActive = true
        backgroundModeUnavailable = false   // reset on each enable

        startExtendedSession()
        startMotionDetection()
        // Mic starts separately when app foregrounds (see startMicIfNeeded)

        WatchSessionManager.shared.activateSafeMode()
        WKInterfaceDevice.current().play(.start)
        print("[WatchSafeModeManager] Safe mode enabled")
    }

    func disable() {
        guard isActive else { return }
        isActive = false

        stopExtendedSession()
        stopMotionDetection()
        stopMic()

        WatchSessionManager.shared.deactivateSafeMode()
        WKInterfaceDevice.current().play(.stop)
        print("[WatchSafeModeManager] Safe mode disabled")
    }

    // MARK: - Call from SwiftUI when app foregrounds / backgrounds

    func appDidForeground() {
        guard isActive else { return }
        startMicIfNeeded()
    }

    func appDidBackground() {
        stopMic()
    }

    // MARK: - Battery Monitoring

    // watchOS has no battery-change notifications (unlike UIDevice on iOS).
    // Poll every 60 seconds — accurate enough for safety warnings without
    // meaningfully impacting power consumption.
    private var batteryTimer: Timer?

    private func setupBatteryMonitoring() {
        WKInterfaceDevice.current().isBatteryMonitoringEnabled = true
        updateBatteryState()

        batteryTimer = Timer.scheduledTimer(withTimeInterval: 60, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.updateBatteryState()
            }
        }
    }

    private func updateBatteryState() {
        let level = WKInterfaceDevice.current().batteryLevel
        batteryLevel = level

        guard level >= 0 else {
            lowBatteryWarning = false
            return
        }

        lowBatteryWarning = level < lowBatteryWarnLevel

        if isActive && level < autoDisableBatteryLevel {
            print("[WatchSafeModeManager] Battery critically low (\(Int(level * 100))%) — auto-disabling safe mode")
            disable()
            // Haptic + subtle alert so the user knows why it turned off
            WKInterfaceDevice.current().play(.failure)
        }
    }

    // MARK: - Extended Runtime Session

    private func startExtendedSession() {
        let session = WKExtendedRuntimeSession()
        extendedSession = session
        session.delegate = self
        session.start()
    }

    private func stopExtendedSession() {
        extendedSession?.invalidate()
        extendedSession = nil
    }

    // MARK: - Motion / Fall Detection

    private func startMotionDetection() {
        guard motionManager.isAccelerometerAvailable else { return }

        motionManager.accelerometerUpdateInterval = 0.1  // 10 Hz

        motionManager.startAccelerometerUpdates(to: motionQueue) { [weak self] data, error in
            guard let data = data, let self = self else { return }

            let magnitude = sqrt(
                data.acceleration.x * data.acceleration.x +
                data.acceleration.y * data.acceleration.y +
                data.acceleration.z * data.acceleration.z
            )

            if magnitude > self.fallAccelThreshold {
                Task { @MainActor [weak self] in
                    self?.triggerAlert(reason: "Fall or impact detected")
                }
            }
        }
    }

    private func stopMotionDetection() {
        motionManager.stopAccelerometerUpdates()
    }

    // MARK: - Microphone (foreground only)

    private func startMicIfNeeded() {
        guard !micListening else { return }

        AVAudioSession.sharedInstance().requestRecordPermission { [weak self] granted in
            guard let self = self else { return }
            Task { @MainActor in
                if granted {
                    self.micPermissionDenied = false
                    self.startAudioEngine()
                } else {
                    self.micPermissionDenied = true
                    print("[WatchSafeModeManager] Mic permission denied — audio detection unavailable")
                }
            }
        }
    }

    private func startAudioEngine() {
        let session = AVAudioSession.sharedInstance()
        do {
            try session.setCategory(.record, mode: .default, options: [.allowBluetooth])
            try session.setActive(true, options: .notifyOthersOnDeactivation)
        } catch {
            print("[WatchSafeModeManager] Audio session error: \(error.localizedDescription)")
            return
        }

        let engine = AVAudioEngine()
        let inputNode = engine.inputNode
        let format = inputNode.outputFormat(forBus: 0)

        inputNode.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self = self else { return }

            guard let channelData = buffer.floatChannelData?[0] else { return }
            let frameCount = Int(buffer.frameLength)
            var peak: Float = 0
            for i in 0..<frameCount {
                let abs = fabsf(channelData[i])
                if abs > peak { peak = abs }
            }

            if peak > self.audioAmplitudeThreshold {
                Task { @MainActor [weak self] in
                    self?.triggerAlert(reason: "Loud distress sound detected")
                }
            }
        }

        do {
            try engine.start()
            audioEngine = engine
            micListening = true
            print("[WatchSafeModeManager] Mic started — threshold: \(audioAmplitudeThreshold)")
        } catch {
            print("[WatchSafeModeManager] Engine start error: \(error.localizedDescription)")
        }
    }

    private func stopMic() {
        audioEngine?.inputNode.removeTap(onBus: 0)
        audioEngine?.stop()
        audioEngine = nil

        try? AVAudioSession.sharedInstance().setActive(false)
        micListening = false
        print("[WatchSafeModeManager] Mic stopped")
    }

    // MARK: - Alert

    private func triggerAlert(reason: String) {
        let now = Date()
        guard now.timeIntervalSince(lastAlertAt) >= alertCooldownSeconds else {
            print("[WatchSafeModeManager] Alert suppressed (cooldown active): \(reason)")
            return
        }
        lastAlertAt = now

        print("[WatchSafeModeManager] ALERT: \(reason)")
        lastAlertReason = reason

        WKInterfaceDevice.current().play(.failure)
        WatchSessionManager.shared.triggerUrgentHelp()
    }
}

// MARK: - WKExtendedRuntimeSessionDelegate

extension WatchSafeModeManager: WKExtendedRuntimeSessionDelegate {

    nonisolated func extendedRuntimeSessionDidStart(_ session: WKExtendedRuntimeSession) {
        print("[WatchSafeModeManager] Extended session started")
    }

    nonisolated func extendedRuntimeSession(
        _ session: WKExtendedRuntimeSession,
        didInvalidateWith reason: WKExtendedRuntimeSessionInvalidationReason,
        error: Error?
    ) {
        print("[WatchSafeModeManager] Extended session ended: \(reason.rawValue)")

        // Code 8 = "client not approved" — permanent authorization failure.
        // Surface it in the UI and stop retrying.
        if let nsError = error as NSError?,
           nsError.domain == "com.apple.CarouselServices.SessionErrorDomain",
           nsError.code == 8 {
            print("[WatchSafeModeManager] Extended session rejected (missing entitlement or provisioning). Not retrying.")
            Task { @MainActor [weak self] in
                self?.backgroundModeUnavailable = true
            }
            return
        }

        // Restart if safe mode is still on
        Task { @MainActor [weak self] in
            guard let self = self, self.isActive else { return }
            self.startExtendedSession()
        }
    }

    nonisolated func extendedRuntimeSessionWillExpire(_ session: WKExtendedRuntimeSession) {
        // ~30 seconds before expiry — restart proactively
        Task { @MainActor [weak self] in
            guard let self = self, self.isActive else { return }
            self.stopExtendedSession()
            self.startExtendedSession()
        }
    }
}
