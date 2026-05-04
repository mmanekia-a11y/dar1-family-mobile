// CheckInLiveActivityWidget.swift — CheckInWidget extension target only
import ActivityKit
import AppIntents
import SwiftUI
import WidgetKit

@main
struct CheckInWidgetBundle: WidgetBundle {
    var body: some Widget {
        if #available(iOS 16.2, *) {
            CheckInLiveActivityWidget()
        }
    }
}

@available(iOS 16.2, *)
struct CheckInLiveActivityWidget: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: CheckInAttributes.self) { context in
            CheckInLockScreenView(context: context)
                .activityBackgroundTint(Color.black.opacity(0.80))
                .activitySystemActionForegroundColor(.white)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Label {
                        Text("Safe Mode")
                            .font(.callout.bold())
                    } icon: {
                        Image(systemName: "shield.fill")
                            .foregroundColor(safeScoreColor(context.state.safeScore))
                    }
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text("\(context.state.safeScore)")
                        .multilineTextAlignment(.trailing)
                        .font(.title3.bold())
                        .foregroundColor(safeScoreColor(context.state.safeScore))
                        .frame(width: 72)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    Text("Safe score")
                        .font(.caption)
                        .foregroundColor(.secondary)
                }
            } compactLeading: {
                Image(systemName: "shield.fill")
                    .foregroundColor(safeScoreColor(context.state.safeScore))
            } compactTrailing: {
                Text("\(context.state.safeScore)")
                    .monospacedDigit()
                    .font(.caption.bold())
                    .frame(width: 36)
                    .foregroundColor(safeScoreColor(context.state.safeScore))
            } minimal: {
                Image(systemName: "shield.fill")
                    .foregroundColor(safeScoreColor(context.state.safeScore))
            }
        }
    }

    func safeScoreColor(_ score: Int) -> Color {
        if score >= 80 { return Color(red: 0.06, green: 0.73, blue: 0.51) } // green
        if score >= 60 { return Color(red: 0.92, green: 0.70, blue: 0.03) } // yellow
        if score >= 30 { return Color(red: 0.97, green: 0.57, blue: 0.09) } // orange
        return .red
    }
}

@available(iOS 16.2, *)
struct CheckInLockScreenView: View {
    let context: ActivityViewContext<CheckInAttributes>

    var scoreColor: Color {
        let s = context.state.safeScore
        if s >= 80 { return Color(red: 0.06, green: 0.73, blue: 0.51) }
        if s >= 60 { return Color(red: 0.92, green: 0.70, blue: 0.03) }
        if s >= 30 { return Color(red: 0.97, green: 0.57, blue: 0.09) }
        return .red
    }

    var body: some View {
        HStack(spacing: 16) {
            Image(systemName: "shield.fill")
                .font(.title2)
                .foregroundColor(scoreColor)

            VStack(alignment: .leading, spacing: 2) {
                Text("SAFE MODE ACTIVE")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundColor(.secondary)
                    .kerning(1.5)
                Text("Safe score")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(.white)
            }

            Spacer()

            Text("\(context.state.safeScore)")
                .font(.system(size: 30, weight: .bold, design: .rounded))
                .monospacedDigit()
                .foregroundColor(scoreColor)
        }
        .frame(maxWidth: .infinity)
        .padding(.horizontal, 20)
        .padding(.vertical, 14)
    }
}
