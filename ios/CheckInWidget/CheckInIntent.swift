// CheckInIntent.swift
// ⚠️  Add this file to BOTH the "Mantle" target AND the "CheckInWidget" extension target in Xcode.
import AppIntents
import ActivityKit

private let kAppGroup = "group.org.reactjs.native.Mantle"
private let kIntervalKey = "checkInIntervalSeconds"
private let kPendingKey = "pendingWidgetCheckIn"

@available(iOS 17.0, *)
struct CheckInIntent: AppIntent {
    static var title: LocalizedStringResource = "Check In"
    static var isDiscoverable: Bool = false

    func perform() async throws -> some IntentResult {
        let defaults = UserDefaults(suiteName: kAppGroup)
        let intervalSeconds = defaults?.double(forKey: kIntervalKey) ?? 300
        let newDeadline = Date().addingTimeInterval(intervalSeconds)

        // Reset the Live Activity timer in-place without opening the app
        for activity in Activity<CheckInAttributes>.activities {
            let current = activity.content.state
            let newState = CheckInAttributes.ContentState(
                deadline: newDeadline,
                urgency: current.urgency,
                safeScore: current.safeScore,
                checkInEnabled: current.checkInEnabled
            )
            await activity.update(.init(state: newState, staleDate: nil))
        }

        // Flag a pending check-in so the main app can sync with the backend on next foreground
        defaults?.set(Date().timeIntervalSince1970, forKey: kPendingKey)

        return .result()
    }
}
