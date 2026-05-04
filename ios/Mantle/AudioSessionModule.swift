/**
 * AudioSessionModule
 *
 * Configures AVAudioSession so the mic can be shared between
 * react-native-audio-recorder-player and @react-native-voice/voice
 * simultaneously on iOS.
 *
 * JS usage:
 *   import { NativeModules } from 'react-native';
 *   await NativeModules.AudioSessionModule.enableMixWithOthers();
 *   // ... start recorder and voice recognizer ...
 *   await NativeModules.AudioSessionModule.resetAudioSession();
 */

import Foundation
import AVFoundation
import React

@objc(AudioSessionModule)
class AudioSessionModule: NSObject {

    override static func requiresMainQueueSetup() -> Bool { return false }

    /// Set category to .playAndRecord with .mixWithOthers so the recorder
    /// and speech recognizer can hold the mic at the same time.
    @objc func enableMixWithOthers(
        _ resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(
                .playAndRecord,
                mode: .default,
                options: [.mixWithOthers, .allowBluetooth, .defaultToSpeaker]
            )
            try session.setActive(true)
            resolve(nil)
        } catch {
            reject("audio_session_error", error.localizedDescription, error)
        }
    }

    /// Restore default audio session (solo ambient) after recording ends.
    @objc func resetAudioSession(
        _ resolve: RCTPromiseResolveBlock,
        rejecter reject: RCTPromiseRejectBlock
    ) {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.soloAmbient)
            try session.setActive(true)
            resolve(nil)
        } catch {
            reject("audio_session_error", error.localizedDescription, error)
        }
    }
}
