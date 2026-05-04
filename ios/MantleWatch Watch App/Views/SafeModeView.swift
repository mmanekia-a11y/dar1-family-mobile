/**
 * SafeModeView
 *
 * Shown as a third tab when Safe Mode is active. Displays:
 *   - Mic status (active only when screen is on, or denied if permission missing)
 *   - Motion/fall detection status (always on in background)
 *   - Background mode availability (warns if extended session rejected)
 *   - Battery level with low-battery caution
 *   - Phone connectivity
 *   - Last alert reason (if any)
 *   - Quick "Turn off Safe Mode" button
 */

import SwiftUI
import WatchKit

struct SafeModeView: View {

    @EnvironmentObject var safeModeManager: WatchSafeModeManager
    @EnvironmentObject var sessionManager: WatchSessionManager

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {

                // Header
                HStack {
                    Image(systemName: "shield.fill")
                        .foregroundColor(.blue)
                    Text("Safe Mode")
                        .font(.system(size: 14, weight: .bold))
                }

                // Safe Score card
                if sessionManager.safeScore >= 0 {
                    safeScoreCard
                }

                Divider()

                // Background mode unavailable warning
                if safeModeManager.backgroundModeUnavailable {
                    warningRow(
                        icon: "moon.zzz.fill",
                        message: "Background mode unavailable — screen-off monitoring limited"
                    )
                }

                // Low battery warning
                if safeModeManager.lowBatteryWarning {
                    warningRow(
                        icon: safeModeManager.batteryLevel < 0.15
                            ? "battery.0percent"
                            : "battery.25percent",
                        message: safeModeManager.batteryLevel < 0.15
                            ? "Battery critical — safe mode will auto-disable"
                            : "Low battery — safe mode uses extra power"
                    )
                }

                // Mic status
                if safeModeManager.micPermissionDenied {
                    statusRow(
                        icon: "mic.slash.fill",
                        color: .orange,
                        label: "Microphone",
                        value: "Permission denied"
                    )
                } else {
                    statusRow(
                        icon: safeModeManager.micListening ? "mic.fill" : "mic.slash.fill",
                        color: safeModeManager.micListening ? .green : .gray,
                        label: "Microphone",
                        value: safeModeManager.micListening ? "Listening" : "Screen off"
                    )
                }

                // Motion status (always active)
                statusRow(
                    icon: "waveform.path",
                    color: .green,
                    label: "Motion",
                    value: "Always on"
                )

                // Battery level row (when monitoring is available)
                if safeModeManager.batteryLevel >= 0 {
                    statusRow(
                        icon: batteryIcon,
                        color: batteryColor,
                        label: "Battery",
                        value: "\(Int(safeModeManager.batteryLevel * 100))%"
                    )
                }

                // Phone connectivity — activation state is stable across screen dims,
                // unlike isReachable which drops whenever the screen sleeps.
                statusRow(
                    icon: sessionManager.isSessionActivated
                        ? "iphone.gen3" : "iphone.gen3.slash",
                    color: sessionManager.isSessionActivated ? .green : .orange,
                    label: "Phone",
                    value: sessionManager.isSessionActivated ? "Connected" : "Disconnected"
                )

                // Last alert
                if !safeModeManager.lastAlertReason.isEmpty {
                    Divider()
                    VStack(alignment: .leading, spacing: 3) {
                        Text("Last Alert")
                            .font(.system(size: 10))
                            .foregroundColor(.gray)
                        Text(safeModeManager.lastAlertReason)
                            .font(.system(size: 11))
                            .foregroundColor(.yellow)
                    }
                }

                Divider()

                // Turn off safe mode
                Button {
                    WKInterfaceDevice.current().play(.click)
                    safeModeManager.disable()
                } label: {
                    Label("Turn Off", systemImage: "shield.slash.fill")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundColor(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .background(Color.gray.opacity(0.4))
                        .cornerRadius(10)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 4)
        }
    }

    // MARK: - Safe score card

    private var safeScoreCard: some View {
        let score = sessionManager.safeScore
        let color = scoreColor(score)
        let label = scoreLabel(score)
        return VStack(spacing: 4) {
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text("\(score)")
                    .font(.system(size: 36, weight: .bold, design: .rounded))
                    .foregroundColor(color)
                Text("/ 100")
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(.gray)
            }
            Text(label)
                .font(.system(size: 11, weight: .semibold))
                .foregroundColor(color)
                .padding(.horizontal, 8)
                .padding(.vertical, 3)
                .background(color.opacity(0.18))
                .cornerRadius(6)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
        .background(Color(white: 0.12))
        .cornerRadius(10)
    }

    private func scoreColor(_ score: Int) -> Color {
        if score >= 80 { return .green }
        if score >= 60 { return Color(red: 0.92, green: 0.7, blue: 0) }  // yellow
        if score >= 30 { return Color(red: 0.98, green: 0.59, blue: 0.08) } // orange
        return .red
    }

    private func scoreLabel(_ score: Int) -> String {
        if score >= 80 { return "CLEAR" }
        if score >= 60 { return "MODERATE" }
        if score >= 30 { return "ELEVATED" }
        return "HIGH RISK"
    }

    // MARK: - Battery helpers

    private var batteryIcon: String {
        let level = safeModeManager.batteryLevel
        if level < 0.15 { return "battery.0percent" }
        if level < 0.35 { return "battery.25percent" }
        if level < 0.60 { return "battery.50percent" }
        if level < 0.85 { return "battery.75percent" }
        return "battery.100percent"
    }

    private var batteryColor: Color {
        let level = safeModeManager.batteryLevel
        if level < 0.15 { return .red }
        if level < 0.25 { return .orange }
        return .green
    }

    // MARK: - Helpers

    private func statusRow(
        icon: String,
        color: Color,
        label: String,
        value: String
    ) -> some View {
        HStack(spacing: 6) {
            Image(systemName: icon)
                .foregroundColor(color)
                .frame(width: 16)
            VStack(alignment: .leading, spacing: 1) {
                Text(label)
                    .font(.system(size: 10))
                    .foregroundColor(.gray)
                Text(value)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundColor(.white)
            }
            Spacer()
        }
    }

    private func warningRow(icon: String, message: String) -> some View {
        HStack(alignment: .top, spacing: 6) {
            Image(systemName: icon)
                .foregroundColor(.orange)
                .frame(width: 16)
                .padding(.top, 1)
            Text(message)
                .font(.system(size: 10, weight: .medium))
                .foregroundColor(.orange)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.vertical, 4)
        .padding(.horizontal, 6)
        .background(Color.orange.opacity(0.12))
        .cornerRadius(8)
    }
}
