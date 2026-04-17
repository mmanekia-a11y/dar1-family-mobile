import AppIntents
import UIKit

@available(iOS 16.0, *)
struct TriggerSOSIntent: AppIntent {
    static let intentClassName = "TriggerSOSIntent"
    static var title: LocalizedStringResource = "Trigger SOS"
    static var description = IntentDescription("Immediately triggers an SOS alert in the Mantle app.")

    // Open the app when triggered so the Native Module can emit the event and JS can process it.
    static var openAppWhenRun: Bool = true
    
    @MainActor
    func perform() async throws -> some IntentResult {
        // Post a notification that our Native Module will catch and forward to JS
        NotificationCenter.default.post(name: Notification.Name("TriggerSOSEvent"), object: nil)
        return .result()
    }
}

@available(iOS 16.0, *)
struct MantleShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: TriggerSOSIntent(),
            phrases: [
                "Trigger SOS on \(.applicationName)",
                "Start emergency in \(.applicationName)"
            ],
            shortTitle: "Trigger SOS",
            systemImageName: "exclamationmark.triangle.fill"
        )
    }
}
