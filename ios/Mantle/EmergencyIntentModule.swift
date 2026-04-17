import Foundation
import React

@objc(EmergencyIntentModule)
class EmergencyIntentModule: RCTEventEmitter {
    
    private var hasListeners = false
    
    override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(handleSOSNotification), name: Notification.Name("TriggerSOSEvent"), object: nil)
    }
    
    @objc private func handleSOSNotification() {
        if hasListeners {
            self.sendEvent(withName: "onSOSTriggered", body: nil)
        }
    }
    
    override func startObserving() {
        hasListeners = true
    }
    
    override func stopObserving() {
        hasListeners = false
    }
    
    override func supportedEvents() -> [String]! {
        return ["onSOSTriggered"]
    }
    
    @objc override static func requiresMainQueueSetup() -> Bool {
        return true
    }
}
