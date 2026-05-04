import SwiftUI
import WatchKit

struct HomeView: View {

    @EnvironmentObject var sessionManager: WatchSessionManager
    @EnvironmentObject var safeModeManager: WatchSafeModeManager

    @State private var holdProgress: CGFloat = 0
    @State private var triggered = false
    @State private var safeTapped = false
    @State private var helpTapped = false
    @State private var showQueuedBanner = false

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
                // callNineOneOneButton

                // Queued delivery banner — shown briefly after SOS sent while offline
                if showQueuedBanner {
                    HStack(spacing: 4) {
                        Image(systemName: "clock.arrow.2.circlepath")
                            .font(.system(size: 9))
                        Text("Queued — will send when connected")
                            .font(.system(size: 9, weight: .medium))
                    }
                    .foregroundColor(.yellow)
                    .padding(.horizontal, 6)
                    .padding(.vertical, 3)
                    .background(Color.yellow.opacity(0.15))
                    .cornerRadius(6)
                    .transition(.opacity.combined(with: .move(edge: .bottom)))
                }
            }
            .padding(5)

            // Connectivity dot — top-right corner
            // Green = phone reachable, Yellow = session active but phone unreachable, Red = session inactive
            VStack {
                HStack {
                    Spacer()
                    Circle()
                        .fill(connectivityColor)
                        .frame(width: 5, height: 5)
                        .padding(.top, 2)
                        .padding(.trailing, 4)
                }
                Spacer()
            }
        }
        .animation(.easeInOut, value: sessionManager.isReachable)
        .animation(.easeInOut, value: sessionManager.isSessionActivated)
    }

    // MARK: - Computed

    /// Green = phone reachable in real-time
    /// Yellow = WatchConnectivity session active but phone not currently reachable (messages will queue)
    /// Red   = WatchConnectivity session not active at all
    private var connectivityColor: Color {
        if sessionManager.isReachable { return .green }
        if sessionManager.isSessionActivated { return .yellow }
        return .red.opacity(0.8)
    }

    // MARK: - SOS Button

    private var emergencyButton: some View {
        ZStack(alignment: .leading) {
            // Base fill
            RoundedRectangle(cornerRadius: 18, style: .continuous)
                .fill(triggered ? Color.green : Color(red: 0.6, green: 0.05, blue: 0.05))
                .opacity(holdProgress > 0 && !triggered ? 0.3 : 1.0)

            // Hold progress fill
            GeometryReader { geo in
                RoundedRectangle(cornerRadius: 18, style: .continuous)
                    .fill(Color(red: 0.6, green: 0.05, blue: 0.05))
                    .frame(width: geo.size.width * holdProgress)
                    .animation(.linear(duration: holdDuration), value: holdProgress)
                    .opacity(triggered ? 0 : 1)
            }

            // Label
            HStack {
                Spacer()
                Group {
                    if triggered {
                        VStack(spacing: 4) {
                            Image(systemName: "checkmark")
                                .font(.system(size: 26, weight: .bold))
                            Text("Sent")
                                .font(.system(size: 14, weight: .bold, design: .rounded))
                        }
                        .foregroundColor(.white)
                    } else {
                        VStack(spacing: 1) {
                            Text("SOS")
                                .font(.system(size: 38, weight: .bold, design: .rounded))
                                .foregroundColor(.white)
                            Text("HOLD")
                                .font(.system(size: 11, weight: .bold, design: .rounded))
                                .foregroundColor(.white.opacity(0.8))
                                .tracking(1.5)
                        }
                    }
                }
                Spacer()
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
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
            safeModeManager.enable()
        } label: {
            VStack(spacing: 6) {
                Image(systemName: "shield.fill")
                    .font(.system(size: 22))
                    .foregroundColor(.blue)
                Text("Safe Mode")
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .foregroundColor(.white)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(Color(white: 0.15))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(safeTapped ? Color.white.opacity(0.15) : Color.clear)
            )
        }
        .buttonStyle(.plain)
        .scaleEffect(safeTapped ? 0.95 : 1.0)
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
            VStack(spacing: 6) {
                Image(systemName: "hand.raised.fill")
                    .font(.system(size: 22))
                    .foregroundColor(.orange)
                Text("Help")
                    .font(.system(size: 12, weight: .semibold, design: .rounded))
                    .foregroundColor(.white)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(Color(white: 0.15))
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(helpTapped ? Color.white.opacity(0.15) : Color.clear)
            )
        }
        .buttonStyle(.plain)
        .scaleEffect(helpTapped ? 0.95 : 1.0)
        .animation(.spring(response: 0.12), value: helpTapped)
    }

    // MARK: - Call 911 Button

    /// Thin bar that dials 911 directly on the paired iPhone via tel: URL.
    /// Distinct from SOS (which sends to the Mantle backend) to avoid confusion.
    // private var callNineOneOneButton: some View {
    //     Button {
    //         WKInterfaceDevice.current().play(.notification)
    //         if let url = URL(string: "tel:911") {
    //             WKExtension.shared().openSystemURL(url)
    //         }
    //     } label: {
    //         HStack(spacing: 4) {
    //             Image(systemName: "phone.fill")
    //                 .font(.system(size: 9, weight: .semibold))
    //             Text("Call 911")
    //                 .font(.system(size: 10, weight: .semibold))
    //                 .tracking(0.3)
    //         }
    //         .foregroundColor(.white.opacity(0.75))
    //         .frame(maxWidth: .infinity)
    //         .padding(.vertical, 4)
    //         .background(Color.white.opacity(0.08))
    //         .cornerRadius(8)
    //     }
    //     .buttonStyle(.plain)
    // }

    // MARK: - Actions

    private func fire911() {
        guard !triggered else { return }
        triggered = true
        holdProgress = 1.0
        WKInterfaceDevice.current().play(.failure)
        sessionManager.triggerSOS()

        // If phone isn't immediately reachable, show a queued delivery notice
        if !sessionManager.isReachable {
            withAnimation { showQueuedBanner = true }
        }

        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            withAnimation(.spring()) {
                triggered = false
                holdProgress = 0
                showQueuedBanner = false
            }
        }
    }
}
