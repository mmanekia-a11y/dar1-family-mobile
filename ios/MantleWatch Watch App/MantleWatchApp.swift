/**
 * MantleWatchApp
 *
 * Entry point for the Mantle Apple Watch companion app.
 * Activates WatchConnectivity on launch so the watch is always ready
 * to send commands to the paired iPhone.
 */

import SwiftUI

@main
struct MantleWatchApp: App {

    @StateObject private var sessionManager = WatchSessionManager.shared
    @StateObject private var safeModeManager = WatchSafeModeManager.shared

    init() {
        WatchSessionManager.shared.activate()
    }

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(sessionManager)
                .environmentObject(safeModeManager)
        }
    }
}
