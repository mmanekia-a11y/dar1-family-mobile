import SwiftUI
import WatchKit

struct HomeView: View {

    @EnvironmentObject var sessionManager: WatchSessionManager
    @EnvironmentObject var safeModeManager: WatchSafeModeManager

    @State private var sosHoldProgress: CGFloat = 0
    @State private var sosTriggered = false

    private let sosHoldDuration: Double = 1.5

    var body: some View {
        VStack(spacing: 6) {

            if !sessionManager.isSessionActivated {
                connectivityWarning
                    .transition(.move(edge: .top).combined(with: .opacity))
            } else {
                Spacer().frame(height: 2)
            }

            // ── SOS Section (Compressed) ───────────
            VStack(spacing: 2) {
                sosButton
            }

            // ── Secondary Actions (Horizontal) ─────
            HStack(spacing: 6) {
                urgentHelpTile
                safeModeTile
            }
            .padding(.horizontal, 2)
            .padding(.bottom, 2)
        }
        .padding(.horizontal, 4)
        .animation(.spring(), value: sessionManager.isSessionActivated)
    }

    // MARK: - Components

    private var connectivityWarning: some View {
        HStack(spacing: 4) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 8))
                .foregroundColor(.yellow)
            Text("Phone Disconnected")
                .font(.system(size: 9, weight: .bold))
                .foregroundColor(.yellow)
        }
        .padding(.vertical, 2)
        .padding(.horizontal, 8)
        .background(Color.yellow.opacity(0.15))
        .cornerRadius(4)
    }

    private var sosButton: some View {
        ZStack {
            // Static background glow
            Circle()
                .fill(Color.red.opacity(0.1))
                .frame(width: 70, height: 70)
                .opacity(sosHoldProgress > 0 ? 0 : 1)

            // Progress Ring
            Circle()
                .trim(from: 0, to: sosHoldProgress)
                .stroke(
                    AngularGradient(gradient: Gradient(colors: [.red, .orange, .red]), center: .center),
                    style: StrokeStyle(lineWidth: 3, lineCap: .round)
                )
                .rotationEffect(.degrees(-90))
                .frame(width: 66, height: 66)

            // Main Button
            ZStack {
                Circle()
                    .fill(sosTriggered ? Color.green : Color.red)
                    .shadow(color: .black.opacity(0.3), radius: 1, x: 0, y: 1)

                VStack(spacing: 0) {
                    Image(systemName: sosTriggered ? "checkmark" : "sos")
                        .font(.system(size: 20, weight: .black))
                    if !sosTriggered {
                        Text("HOLD")
                            .font(.system(size: 7, weight: .heavy))
                            .tracking(0.5)
                    }
                }
            }
            .frame(width: 58, height: 58)
        }
        .contentShape(Circle())
        .onLongPressGesture(
            minimumDuration: sosHoldDuration,
            pressing: { isPressing in
                if isPressing {
                    withAnimation(.linear(duration: sosHoldDuration)) {
                        sosHoldProgress = 1.0
                    }
                } else if !sosTriggered {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.6)) {
                        sosHoldProgress = 0
                    }
                }
            },
            perform: {
                fireSOS()
            }
        )
    }

    private var urgentHelpTile: some View {
        Button {
            WKInterfaceDevice.current().play(.notification)
            sessionManager.triggerUrgentHelp()
        } label: {
            VStack(spacing: 4) {
                Image(systemName: "person.fill.badge.plus")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundColor(.orange)
                
                Text("Urgent")
                    .font(.system(size: 11, weight: .bold))
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
            .background(Color.white.opacity(0.1))
            .cornerRadius(10)
        }
        .buttonStyle(.plain)
    }

    private var safeModeTile: some View {
        Button {
            WKInterfaceDevice.current().play(.click)
            if safeModeManager.isActive {
                safeModeManager.disable()
            } else {
                safeModeManager.enable()
            }
        } label: {
            VStack(spacing: 4) {
                Image(systemName: safeModeManager.isActive ? "shield.fill" : "shield")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundColor(safeModeManager.isActive ? .blue : .gray)
                
                Text(safeModeManager.isActive ? "Safe On" : "Safe Mode")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(safeModeManager.isActive ? .blue : .white)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 8)
            .background(Color.white.opacity(0.1))
            .cornerRadius(10)
        }
        .buttonStyle(.plain)
    }

    // MARK: - SOS fire

    private func fireSOS() {
        guard !sosTriggered else { return }
        sosTriggered = true
        sosHoldProgress = 1.0

        WKInterfaceDevice.current().play(.failure) // strong haptic
        sessionManager.triggerSOS()

        // Reset after 3 seconds
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            withAnimation {
                sosTriggered = false
                sosHoldProgress = 0
            }
        }
    }
}
