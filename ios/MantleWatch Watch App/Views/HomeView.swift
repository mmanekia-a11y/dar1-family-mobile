import SwiftUI
import WatchKit

struct HomeView: View {

    @EnvironmentObject var sessionManager: WatchSessionManager
    @EnvironmentObject var safeModeManager: WatchSafeModeManager

    @State private var holdProgress: CGFloat = 0
    @State private var triggered = false
    @State private var safeTapped = false
    @State private var helpTapped = false

    private let holdDuration: Double = 1.2

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()

            VStack(spacing: 5) {
                emergencyButton
                HStack(spacing: 5) {
                    safeModeButton
                    helpButton
                }
            }
            .padding(5)

            // Connectivity dot — top-right corner overlay, non-intrusive
            VStack {
                HStack {
                    Spacer()
                    Circle()
                        .fill(sessionManager.isSessionActivated ? Color.green : Color.red.opacity(0.8))
                        .frame(width: 5, height: 5)
                        .padding(.top, 2)
                        .padding(.trailing, 4)
                }
                Spacer()
            }
        }
        .animation(.easeInOut, value: sessionManager.isSessionActivated)
    }

    // MARK: - 911 Button

    private var emergencyButton: some View {
        ZStack(alignment: .leading) {
            // Hold progress fill
            GeometryReader { geo in
                RoundedRectangle(cornerRadius: 14)
                    .fill(
                        LinearGradient(
                            colors: [Color.orange, Color.red],
                            startPoint: .leading, endPoint: .trailing
                        )
                    )
                    .frame(width: geo.size.width * holdProgress)
                    .animation(.linear(duration: holdDuration), value: holdProgress)
            }

            // Base fill
            RoundedRectangle(cornerRadius: 14)
                .fill(
                    triggered
                        ? LinearGradient(
                            colors: [Color(red: 0.1, green: 0.72, blue: 0.3), Color(red: 0.05, green: 0.45, blue: 0.18)],
                            startPoint: .leading, endPoint: .trailing)
                        : LinearGradient(
                            colors: [Color(red: 0.92, green: 0.1, blue: 0.1), Color(red: 0.6, green: 0, blue: 0)],
                            startPoint: .leading, endPoint: .trailing)
                )
                .opacity(holdProgress > 0 && !triggered ? 0.35 : 1.0)

            // Label
            HStack {
                Spacer()
                if triggered {
                    HStack(spacing: 6) {
                        Image(systemName: "checkmark")
                            .font(.system(size: 18, weight: .black))
                        Text("Sent")
                            .font(.system(size: 18, weight: .black, design: .rounded))
                    }
                    .foregroundColor(.white)
                } else {
                    HStack(alignment: .lastTextBaseline, spacing: 7) {
                        Text("911")
                            .font(.system(size: 28, weight: .black, design: .rounded))
                            .foregroundColor(.white)
                        Text("HOLD")
                            .font(.system(size: 9, weight: .heavy))
                            .foregroundColor(.white.opacity(0.55))
                            .tracking(1.5)
                    }
                }
                Spacer()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .onLongPressGesture(
            minimumDuration: holdDuration,
            pressing: { isPressing in
                if isPressing {
                    withAnimation(.linear(duration: holdDuration)) {
                        holdProgress = 1.0
                    }
                } else if !triggered {
                    withAnimation(.spring(response: 0.3, dampingFraction: 0.6)) {
                        holdProgress = 0
                    }
                }
            },
            perform: { fire911() }
        )
    }

    // MARK: - Safe Mode Button

    private var safeModeButton: some View {
        Button {
            WKInterfaceDevice.current().play(.click)
            withAnimation(.spring(response: 0.12)) { safeTapped = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                withAnimation { safeTapped = false }
            }
            sessionManager.activateSafeMode()
        } label: {
            VStack(spacing: 5) {
                Image(systemName: "shield.fill")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundColor(.white)
                Text("Safe Mode")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundColor(.white)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(
                RoundedRectangle(cornerRadius: 12)
                    .fill(
                        LinearGradient(
                            colors: safeTapped
                                ? [Color(red: 0.3, green: 0.6, blue: 1.0), Color(red: 0.15, green: 0.35, blue: 0.85)]
                                : [Color(red: 0.12, green: 0.32, blue: 0.72), Color(red: 0.06, green: 0.16, blue: 0.46)],
                            startPoint: .top, endPoint: .bottom
                        )
                    )
            )
        }
        .buttonStyle(.plain)
        .scaleEffect(safeTapped ? 0.93 : 1.0)
        .animation(.spring(response: 0.12), value: safeTapped)
    }

    // MARK: - Help Button

    private var helpButton: some View {
        Button {
            WKInterfaceDevice.current().play(.notification)
            withAnimation(.spring(response: 0.12)) { helpTapped = true }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
                withAnimation { helpTapped = false }
            }
            sessionManager.triggerUrgentHelp()
        } label: {
            VStack(spacing: 5) {
                Image(systemName: "hand.raised.fill")
                    .font(.system(size: 20, weight: .semibold))
                    .foregroundColor(.white)
                Text("Help")
                    .font(.system(size: 11, weight: .bold))
                    .foregroundColor(.white)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(
                RoundedRectangle(cornerRadius: 12)
                    .fill(
                        LinearGradient(
                            colors: helpTapped
                                ? [Color(red: 1.0, green: 0.62, blue: 0.12), Color(red: 0.85, green: 0.38, blue: 0)]
                                : [Color(red: 0.82, green: 0.42, blue: 0.0), Color(red: 0.5, green: 0.2, blue: 0.0)],
                            startPoint: .top, endPoint: .bottom
                        )
                    )
            )
        }
        .buttonStyle(.plain)
        .scaleEffect(helpTapped ? 0.93 : 1.0)
        .animation(.spring(response: 0.12), value: helpTapped)
    }

    // MARK: - Actions

    private func fire911() {
        guard !triggered else { return }
        triggered = true
        holdProgress = 1.0
        WKInterfaceDevice.current().play(.failure)
        sessionManager.triggerSOS()

        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            withAnimation(.spring()) {
                triggered = false
                holdProgress = 0
            }
        }
    }
}
