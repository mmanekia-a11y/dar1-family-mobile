/**
 * SafeModeView
 *
 * Shown as a third tab when Safe Mode is active. Displays:
 *   - Mic status (active only when screen is on)
 *   - Motion/fall detection status (always on in background)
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

                Divider()

                // Mic status
                statusRow(
                    icon: safeModeManager.micListening
                        ? "mic.fill" : "mic.slash.fill",
                    color: safeModeManager.micListening ? .green : .gray,
                    label: "Microphone",
                    value: safeModeManager.micListening
                        ? "Listening" : "Screen off"
                )

                // Motion status (always active)
                statusRow(
                    icon: "waveform.path",
                    color: .green,
                    label: "Motion",
                    value: "Always on"
                )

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

    // MARK: - Helper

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
}
