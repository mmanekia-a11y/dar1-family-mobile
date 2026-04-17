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

    // MARK: - Private

    private var extendedSession: WKExtendedRuntimeSession?
    private let motionManager = CMMotionManager()
    private var audioEngine: AVAudioEngine?
    private var motionQueue = OperationQueue()

    // Thresholds
    private let fallAccelThreshold: Double = 2.5  // g-force for fall/impact detection
    private let audioAmplitudeThreshold: Float = 0.30  // shout ≈ 0.3–0.5; was 0.85 (too high)

    // Cooldown — prevents alert spam across consecutive audio buffers
    private let alertCooldownSeconds: TimeInterval = 5.0
    private var lastAlertAt: Date = .distantPast

    private override init() { super.init() }

    // MARK: - Safe Mode On/Off

    func enable() {
        guard !isActive else { return }
        isActive = true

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

    // MARK: - Extended Runtime Session

    private func startExtendedSession() {
        // Assign to the retained property BEFORE calling start() —
        // otherwise the session can be deallocated before the async start completes.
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
            guard let data = data else { return }

            let magnitude = sqrt(
                data.acceleration.x * data.acceleration.x +
                data.acceleration.y * data.acceleration.y +
                data.acceleration.z * data.acceleration.z
            )

            if magnitude > (self?.fallAccelThreshold ?? 2.5) {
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

        // Request permission first — watchOS silently fails without this
        AVAudioSession.sharedInstance().requestRecordPermission { [weak self] granted in
            guard let self = self else { return }
            guard granted else {
                print("[WatchSafeModeManager] Mic permission denied")
                return
            }
            Task { @MainActor in
                self.startAudioEngine()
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

            // Measure peak amplitude across all frames in this buffer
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

        // Strong haptic to wake up the user / notify
        WKInterfaceDevice.current().play(.failure)

        // Tell the phone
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

        // Code 8 = "client not approved" — a permanent authorization failure.
        // Retrying immediately would just spam the log endlessly.
        if let nsError = error as NSError?,
           nsError.domain == "com.apple.CarouselServices.SessionErrorDomain",
           nsError.code == 8 {
            print("[WatchSafeModeManager] Extended session rejected (missing entitlement or provisioning). Not retrying.")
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
