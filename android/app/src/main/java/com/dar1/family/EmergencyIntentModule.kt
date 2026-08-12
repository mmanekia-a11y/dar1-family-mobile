package com.dar1.family

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.util.Log
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule

/**
 * EmergencyIntentModule
 *
 * Android equivalent of the iOS EmergencyIntentModule (NotificationCenter → onSOSTriggered).
 *
 * On Android there is no Siri / App Intents system, so the trigger mechanism is a local
 * broadcast with action "com.mantle.TRIGGER_SOS". Anything inside the app (or a future
 * tile / shortcut) can fire that broadcast to activate the SOS flow just like the
 * Apple Watch does on iOS.
 *
 * Usage from elsewhere in the app (Kotlin/Java):
 *   reactContext.sendBroadcast(Intent("com.mantle.TRIGGER_SOS"))
 *
 * JS side is unchanged — EmergencyIntentEmitter.addListener('onSOSTriggered', handler).
 */
private const val TAG = "EmergencyIntent"
private const val ACTION_TRIGGER_SOS = "com.mantle.TRIGGER_SOS"

class EmergencyIntentModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    private var hasListeners = false

    private val sosReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == ACTION_TRIGGER_SOS) {
                Log.d(TAG, "📡 TRIGGER_SOS broadcast received")
                if (hasListeners) {
                    reactContext
                        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit("onSOSTriggered", null)
                }
            }
        }
    }

    init {
        Log.d(TAG, "✅ EmergencyIntentModule init")
        val filter = IntentFilter(ACTION_TRIGGER_SOS)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            reactContext.registerReceiver(sosReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            reactContext.registerReceiver(sosReceiver, filter)
        }
    }

    override fun getName() = "EmergencyIntentModule"

    @ReactMethod
    fun addListener(eventName: String) {
        Log.d(TAG, "addListener('$eventName')")
        hasListeners = true
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        Log.d(TAG, "removeListeners($count)")
        hasListeners = false
    }

    override fun onCatalystInstanceDestroy() {
        super.onCatalystInstanceDestroy()
        Log.d(TAG, "onCatalystInstanceDestroy — unregistering receiver")
        try { reactContext.unregisterReceiver(sosReceiver) } catch (_: Exception) {}
    }
}
