/**
 * ActiveIncidentView
 *
 * Shows live incident state pushed from the iPhone:
 *   - Incident type and status
 *   - Responding person + ETA
 *   - Quick "I'm OK" / cancel button
 */

import SwiftUI
import WatchKit

struct ActiveIncidentView: View {

    @EnvironmentObject var sessionManager: WatchSessionManager
    @State private var cancelConfirming = false

    var hasActiveIncident: Bool {
        sessionManager.incidentStatus == "active"
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {

                if hasActiveIncident {
                    activeContent
                } else {
                    idleContent
                }
            }
            .padding(.horizontal, 4)
        }
    }

    // MARK: - Active incident content

    private var activeContent: some View {
        VStack(alignment: .leading, spacing: 8) {

            // Status header
            HStack {
                Circle()
                    .fill(Color.red)
                    .frame(width: 8, height: 8)
                    .overlay(
                        Circle().stroke(Color.red.opacity(0.4), lineWidth: 2)
                    )
                Text("ACTIVE")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundColor(.red)
            }

            // Incident type
            if !sessionManager.incidentType.isEmpty {
                Label(sessionManager.incidentType,
                      systemImage: iconForType(sessionManager.incidentType))
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(.white)
            }

            Divider()

            // Responder info
            if !sessionManager.responderName.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    Text("Responder")
                        .font(.system(size: 10))
                        .foregroundColor(.gray)
                    Text(sessionManager.responderName)
                        .font(.system(size: 13, weight: .medium))
                }
            }

            if !sessionManager.responderETA.isEmpty {
                VStack(alignment: .leading, spacing: 3) {
                    Text("ETA")
                        .font(.system(size: 10))
                        .foregroundColor(.gray)
                    Text(sessionManager.responderETA)
                        .font(.system(size: 16, weight: .bold))
                        .foregroundColor(.green)
                }
            }

            Divider()

            // I'm OK check-in
            Button {
                WKInterfaceDevice.current().play(.success)
                sessionManager.sendCheckIn()
            } label: {
                Label("I'm OK", systemImage: "hand.thumbsup.fill")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(.white)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 8)
                    .background(Color.green)
                    .cornerRadius(10)
            }
            .buttonStyle(.plain)

            // False alarm / cancel — two-tap confirmation to prevent accidental cancel
            if cancelConfirming {
                Button {
                    WKInterfaceDevice.current().play(.click)
                    sessionManager.cancelSOS()
                    cancelConfirming = false
                } label: {
                    Label("Confirm Cancel", systemImage: "xmark.circle.fill")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(.white)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 7)
                        .background(Color.orange)
                        .cornerRadius(10)
                }
                .buttonStyle(.plain)
                .transition(.opacity.combined(with: .scale(scale: 0.95)))
            } else {
                Button {
                    WKInterfaceDevice.current().play(.click)
                    withAnimation { cancelConfirming = true }
                    // Auto-reset confirmation after 4 seconds
                    DispatchQueue.main.asyncAfter(deadline: .now() + 4) {
                        withAnimation { cancelConfirming = false }
                    }
                } label: {
                    Label("False Alarm", systemImage: "xmark.circle")
                        .font(.system(size: 12, weight: .medium))
                        .foregroundColor(.gray)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 7)
                        .background(Color.white.opacity(0.07))
                        .cornerRadius(10)
                }
                .buttonStyle(.plain)
            }
        }
    }

    // MARK: - Idle content

    private var idleContent: some View {
        VStack(spacing: 8) {
            Image(systemName: "checkmark.shield.fill")
                .font(.system(size: 30))
                .foregroundColor(.green)
                .padding(.top, 10)

            Text("No Active Incident")
                .font(.system(size: 13, weight: .semibold))
                .foregroundColor(.white)
                .multilineTextAlignment(.center)

            Text("Use SOS or Urgent Help\non the previous screen")
                .font(.system(size: 11))
                .foregroundColor(.gray)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity)
    }

    // MARK: - Helpers

    private func iconForType(_ type: String) -> String {
        switch type.lowercased() {
        case "medical": return "cross.case.fill"
        case "fire":    return "flame.fill"
        case "security": return "lock.shield.fill"
        default:        return "exclamationmark.triangle.fill"
        }
    }
}
