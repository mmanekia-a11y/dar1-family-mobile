package com.dar1.family

import android.util.Log
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * RFTScanModule (Android)
 *
 * Thin forwarder to RFTButtonModule — mirrors the iOS RFTScanModule pattern.
 *
 * On iOS, RFTScanModule is a plain RCTBridgeModule (not EventEmitter) that delegates
 * to RFTButtonModule.shared. This exists because the New Architecture strips @ReactMethod
 * entries from EventEmitter subclasses. We mirror the same split on Android so
 * SettingsScreen.tsx can call RFTScanModule.startBLEScan() / connectToPeripheral() etc.
 * while all events still flow through RFTButtonModule's NativeEventEmitter.
 */
private const val TAG = "RFTScan"

class RFTScanModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName() = "RFTScanModule"

    @ReactMethod
    fun startBLEScan() {
        Log.d(TAG, "startBLEScan() → forwarding to RFTButtonModule")
        RFTButtonModule.instance?.startBLEScan()
            ?: Log.w(TAG, "RFTButtonModule.instance is null")
    }

    @ReactMethod
    fun stopBLEScan() {
        Log.d(TAG, "stopBLEScan() → forwarding to RFTButtonModule")
        RFTButtonModule.instance?.stopBLEScan()
            ?: Log.w(TAG, "RFTButtonModule.instance is null")
    }

    @ReactMethod
    fun disconnectBLE() {
        Log.d(TAG, "disconnectBLE() → forwarding to RFTButtonModule")
        RFTButtonModule.instance?.disconnectBLE()
            ?: Log.w(TAG, "RFTButtonModule.instance is null")
    }

    @ReactMethod
    fun getBLEStatus() {
        Log.d(TAG, "getBLEStatus() → forwarding to RFTButtonModule")
        RFTButtonModule.instance?.getBLEStatus()
            ?: Log.w(TAG, "RFTButtonModule.instance is null")
    }

    @ReactMethod
    fun connectToPeripheral(id: String) {
        Log.d(TAG, "connectToPeripheral($id) → forwarding to RFTButtonModule")
        RFTButtonModule.instance?.connectToPeripheral(id)
            ?: Log.w(TAG, "RFTButtonModule.instance is null")
    }
}
