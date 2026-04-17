/**
 * ContentView — root tab navigator for the Mantle watch app.
 *
 * Tab 1 (default): HomeView       — SOS / Urgent Help / Safe Mode
 * Tab 2:           ActiveView      — live incident status
 * Tab 3 (safe mode only): SafeModeView — safe mode monitoring status
 */

import SwiftUI

struct ContentView: View {

    @EnvironmentObject var sessionManager: WatchSessionManager
    @EnvironmentObject var safeModeManager: WatchSafeModeManager

    var body: some View {
        TabView {
            HomeView()
                .tag(0)

            ActiveIncidentView()
                .tag(1)

            if safeModeManager.isActive {
                SafeModeView()
                    .tag(2)
            }
        }
        .tabViewStyle(.page)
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
