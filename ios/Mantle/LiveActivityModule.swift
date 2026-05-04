import Foundation
import ActivityKit
import React

private let kAppGroup = "group.org.reactjs.native.Mantle"
private let kIntervalKey = "checkInIntervalSeconds"
private let kPendingKey = "pendingWidgetCheckIn"

@objc(LiveActivityModule)
class LiveActivityModule: NSObject {

    @objc static func requiresMainQueueSetup() -> Bool { false }

    private var activityId: String?

    @objc(startActivity:urgency:safeScore:checkInEnabled:)
    func startActivity(_ deadlineMs: Double, urgency: String, safeScore: Double, checkInEnabled: Bool) {
        guard #available(iOS 16.2, *) else {
            print("[LiveActivityModule] Skipped: iOS 16.2+ required")
            return
        }
        guard ActivityAuthorizationInfo().areActivitiesEnabled else {
            print("[LiveActivityModule] Skipped: Live Activities are disabled (check Settings > Notifications > Mantle > Live Activities)")
            return
        }

        endAllActivities()

        let deadline = Date(timeIntervalSince1970: deadlineMs / 1000.0)
        let state = CheckInAttributes.ContentState(
            deadline: deadline,
            urgency: urgency,
            safeScore: Int(safeScore),
            checkInEnabled: checkInEnabled
        )

        // Store the interval in the shared App Group so CheckInIntent can reset the timer
        let intervalSeconds = deadlineMs / 1000.0 - Date().timeIntervalSince1970
        UserDefaults(suiteName: kAppGroup)?.set(max(intervalSeconds, 60), forKey: kIntervalKey)

        do {
            let activity = try Activity<CheckInAttributes>.request(
                attributes: CheckInAttributes(),
                content: .init(state: state, staleDate: nil),
                pushType: nil
            )
            activityId = activity.id
            print("[LiveActivityModule] Started activity id=\(activity.id) deadline=\(deadline) checkInEnabled=\(checkInEnabled)")
        } catch {
            print("[LiveActivityModule] startActivity failed: \(error.localizedDescription)")
        }
    }

    @objc(updateActivity:urgency:safeScore:checkInEnabled:)
    func updateActivity(_ deadlineMs: Double, urgency: String, safeScore: Double, checkInEnabled: Bool) {
        guard #available(iOS 16.2, *) else { return }
        let deadline = Date(timeIntervalSince1970: deadlineMs / 1000.0)
        let state = CheckInAttributes.ContentState(
            deadline: deadline,
            urgency: urgency,
            safeScore: Int(safeScore),
            checkInEnabled: checkInEnabled
        )
        Task {
            guard let id = activityId,
                  let activity = Activity<CheckInAttributes>.activities.first(where: { $0.id == id })
            else { return }
            await activity.update(.init(state: state, staleDate: nil))
        }
    }

    @objc func endActivity() {
        guard #available(iOS 16.2, *) else { return }
        endAllActivities()
    }

    /// Returns true (and clears the flag) if the lock screen widget check-in button was tapped
    /// since the last time this was called. Call this whenever the app comes to the foreground.
    @objc(consumePendingWidgetCheckIn:rejecter:)
    func consumePendingWidgetCheckIn(_ resolve: @escaping RCTPromiseResolveBlock,
                                     rejecter reject: @escaping RCTPromiseRejectBlock) {
        let defaults = UserDefaults(suiteName: kAppGroup)
        let timestamp = defaults?.double(forKey: kPendingKey) ?? 0
        if timestamp > 0 {
            defaults?.removeObject(forKey: kPendingKey)
            resolve(true)
        } else {
            resolve(false)
        }
    }

    @available(iOS 16.2, *)
    private func endAllActivities() {
        Task {
            for activity in Activity<CheckInAttributes>.activities {
                await activity.end(.none, dismissalPolicy: .immediate)
            }
            activityId = nil
        }
    }

    @objc static func requiresMainQueueSetup() -> Bool { false }
}

extension LiveActivityModule: RCTBridgelessURLComponents {}

