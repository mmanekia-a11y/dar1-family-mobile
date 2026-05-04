/**
 * ContentView — root tab navigator for the Mantle watch app.
 *
 * Tab 1 (always):         HomeView        — SOS / Urgent Help / Safe Mode
 * Tab 2 (active only):    ActiveView      — live incident status (hidden when no incident)
 * Tab 3 (safe mode only): SafeModeView   — safe mode monitoring status
 */

import SwiftUI

struct ContentView: View {

    @EnvironmentObject var sessionManager: WatchSessionManager
    @EnvironmentObject var safeModeManager: WatchSafeModeManager

    @State private var selectedTab: Int = 0

    var body: some View {
        TabView(selection: $selectedTab) {
            HomeView()
                .tag(0)

            // Only surfaced as a swipeable tab when there is an active incident.
            // This prevents a confusing empty status tab during normal operation.
            if sessionManager.incidentStatus == "active" {
                ActiveIncidentView()
                    .tag(1)
            }

            if safeModeManager.isActive {
                SafeModeView()
                    .tag(2)
            }
        }
        .tabViewStyle(.page)
        // Navigate to SafeModeView automatically when safe mode activates
        .onChange(of: safeModeManager.isActive) { active in
            withAnimation {
                selectedTab = active ? 2 : 0
            }
        }
        // Notify safe mode manager when app foregrounds/backgrounds
        .onReceive(
            NotificationCenter.default.publisher(for: WKExtension.applicationDidBecomeActiveNotification)
        ) { _ in
            safeModeManager.appDidForeground()
        }
        .onReceive(
            NotificationCenter.default.publisher(for: WKExtension.applicationWillResignActiveNotification)
        ) { _ in
            safeModeManager.appDidBackground()
        }
    }
}
