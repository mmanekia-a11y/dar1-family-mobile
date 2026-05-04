// CheckInAttributes.swift
// ⚠️  Add this file to BOTH the main "Mantle" target AND the "CheckInWidget" extension target in Xcode.
import ActivityKit
import Foundation

struct CheckInAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        /// When the next check-in is due — drives the live countdown automatically
        var deadline: Date
        /// "amber" | "orange" | "red"
        var urgency: String
        /// 1–100 safe score (higher = safer); shown when checkInEnabled is false
        var safeScore: Int
        /// Whether check-in capability is active; false → show safe score instead of timer
        var checkInEnabled: Bool
    }
}
