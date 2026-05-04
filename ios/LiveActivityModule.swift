import Foundation
import ActivityKit
import React

@objc(LiveActivityModule)
class LiveActivityModule: NSObject {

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
