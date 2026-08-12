package com.dar1.family

// ─────────────────────────────────────────────────────────────────────────────
// RFT custom service UUIDs (firmware updated 2026-05-07) — must match iOS
//   Service:        73651000-6967-6f6c-6f6e-686365544652
//   Characteristic: 73651001-6967-6f6c-6f6e-686365544652  (notify)
//
// IAS Immediate Alert Service (BLE SIG standard)
//   Service:        0x1802   Alert Level characteristic: 0x2A06
//   Write 0x00 back to 0x2A06 two seconds after a button press to clear incident.
//
// Battery Service (BLE SIG standard)
//   Service:        0x180F   Battery Level characteristic: 0x2A19  (read + notify)
// ─────────────────────────────────────────────────────────────────────────────

import android.bluetooth.*
import android.bluetooth.le.*
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.facebook.react.bridge.*
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.util.UUID

// Full 128-bit form of the short BLE SIG UUIDs
private fun bleUuid(short: String) = UUID.fromString("0000$short-0000-1000-8000-00805f9b34fb")

private val RFT_SERVICE_UUID     = UUID.fromString("73651000-6967-6f6c-6f6e-686365544652")
private val RFT_BUTTON_CHAR_UUID = UUID.fromString("73651001-6967-6f6c-6f6e-686365544652")
private val IAS_SERVICE_UUID     = bleUuid("1802")
private val IAS_ALERT_CHAR_UUID  = bleUuid("2a06")
private val BATT_SERVICE_UUID    = bleUuid("180f")
private val BATT_LEVEL_CHAR_UUID = bleUuid("2a19")
private val CCCD_UUID            = bleUuid("2902")   // Client Characteristic Configuration Descriptor

// RFT BLE device names all start with this prefix (matching iOS guard)
private const val RFT_NAME_PREFIX = "HA_PDT"
private const val SENSYNE_NAME    = "Sensyne"
private const val TAG             = "RFTButton"

class RFTButtonModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    companion object {
        var instance: RFTButtonModule? = null
            private set

        /** Called by MainActivity when it intercepts a volume-up keypress. */
        fun emitVolumeUp() {
            Log.d(TAG, "emitVolumeUp() from MainActivity")
            instance?.onVolumeUp()
        }
    }

    // ── Listener tracking ────────────────────────────────────────────────────
    private var listenersAttached = false
    private var pendingPress = false

    // ── Classic BT (Sensyne) ─────────────────────────────────────────────────
    private val btReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            Log.d(TAG, "BT broadcast: ${intent.action}")
            when (intent.action) {
                BluetoothAdapter.ACTION_STATE_CHANGED,
                "android.bluetooth.device.action.ACL_CONNECTED",
                "android.bluetooth.device.action.ACL_DISCONNECTED" -> emitSensynePairedState()
            }
        }
    }

    // ── BLE state ────────────────────────────────────────────────────────────
    private val bleAdapter: BluetoothAdapter? by lazy {
        (reactContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
    }
    private var bleScanner: BluetoothLeScanner? = null
    private var bleGatt: BluetoothGatt? = null
    private var iasAlertChar: BluetoothGattCharacteristic? = null
    private var isScanning = false
    private var isBLEConnected = false
    private var bleBatteryLevel: Int? = null
    /** Peripheral saved by user intent (non-null = reconnect on drop; null = user unpaired) */
    private var connectedDeviceAddress: String? = null
    /** Discovered devices during scan — address → device */
    private val discoveredDevices = mutableMapOf<String, BluetoothDevice>()

    private val mainHandler = Handler(Looper.getMainLooper())

    // ── Init / destroy ───────────────────────────────────────────────────────

    init {
        instance = this
        Log.d(TAG, "✅ RFTButtonModule init")
        val filter = IntentFilter().apply {
            addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
            addAction("android.bluetooth.device.action.ACL_CONNECTED")
            addAction("android.bluetooth.device.action.ACL_DISCONNECTED")
        }
        reactContext.registerReceiver(btReceiver, filter)
    }

    override fun getName() = "RFTButtonModule"

    override fun onCatalystInstanceDestroy() {
        super.onCatalystInstanceDestroy()
        Log.d(TAG, "onCatalystInstanceDestroy")
        try { reactContext.unregisterReceiver(btReceiver) } catch (_: Exception) {}
        stopBLEScanInternal()
        bleGatt?.close()
        bleGatt = null
        instance = null
    }

    // ── Sensyne (Classic BT HID via volume key) ──────────────────────────────

    fun onVolumeUp() {
        Log.d(TAG, "🔴 Volume UP — firing onRFTButtonPress")
        fireButtonPress("sensyne", null)
    }

    private fun isSensynePaired(): Boolean {
        return try {
            val adapter = bleAdapter ?: return false
            if (!adapter.isEnabled) return false
            adapter.bondedDevices?.any { it.name == SENSYNE_NAME } ?: false
        } catch (e: SecurityException) {
            Log.e(TAG, "SecurityException reading bondedDevices", e)
            false
        }
    }

    private fun emitSensynePairedState() {
        val paired = isSensynePaired()
        Log.d(TAG, "emitSensynePairedState → $paired")
        if (!listenersAttached) return
        emit("onRFTPairedChanged", Arguments.createMap().apply {
            putBoolean("paired", paired)
            putString("source", "sensyne")
        })
    }

    // ── BLE: JS-callable scan / connect / disconnect ─────────────────────────

    @ReactMethod
    fun startBLEScan() {
        Log.d(TAG, "📡 startBLEScan")
        val adapter = bleAdapter
        if (adapter == null || !adapter.isEnabled) {
            Log.w(TAG, "Bluetooth not available or disabled")
            return
        }
        bleScanner = adapter.bluetoothLeScanner
        if (bleScanner == null) {
            Log.w(TAG, "BluetoothLeScanner is null (BT off?)")
            return
        }
        if (isScanning) {
            Log.d(TAG, "Already scanning — skipping")
            return
        }
        isScanning = true
        discoveredDevices.clear()
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        // No filter — scan all devices, same approach as iOS
        try {
            bleScanner!!.startScan(null, settings, scanCallback)
            Log.d(TAG, "🔍 BLE scan started (no service filter — looking for prefix '$RFT_NAME_PREFIX')")
        } catch (e: SecurityException) {
            Log.e(TAG, "BLUETOOTH_SCAN permission missing", e)
            isScanning = false
            return
        }
        if (listenersAttached) {
            emit("onRFTPairedChanged", Arguments.createMap().apply {
                putBoolean("paired", false)
                putString("source", "ble")
                putBoolean("scanning", true)
            })
        }
    }

    @ReactMethod
    fun stopBLEScan() {
        Log.d(TAG, "🛑 stopBLEScan")
        stopBLEScanInternal()
    }

    @ReactMethod
    fun connectToPeripheral(id: String) {
        val device = discoveredDevices[id]
        if (device == null) {
            Log.w(TAG, "connectToPeripheral: no discovered device with address $id")
            return
        }
        Log.d(TAG, "🔗 User selected — connecting to \"${device.name ?: id}\"…")
        stopBLEScanInternal()
        connectedDeviceAddress = id
        connectGatt(device)
        discoveredDevices.clear()
    }

    @ReactMethod
    fun disconnectBLE() {
        Log.d(TAG, "🔌 disconnectBLE — user unpaired")
        stopBLEScanInternal()
        connectedDeviceAddress = null   // nil = don't auto-reconnect
        isBLEConnected = false
        bleBatteryLevel = null
        iasAlertChar = null
        bleGatt?.disconnect()
        bleGatt?.close()
        bleGatt = null
    }

    // ── BLE internals ────────────────────────────────────────────────────────

    private fun stopBLEScanInternal() {
        if (!isScanning) return
        isScanning = false
        try {
            bleScanner?.stopScan(scanCallback)
            Log.d(TAG, "🛑 BLE scan stopped")
        } catch (e: SecurityException) {
            Log.e(TAG, "stopScan SecurityException", e)
        }
    }

    private fun connectGatt(device: BluetoothDevice) {
        Log.d(TAG, "connectGatt → ${device.name ?: device.address}")
        try {
            bleGatt?.close()
            bleGatt = device.connectGatt(reactContext, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
        } catch (e: SecurityException) {
            Log.e(TAG, "connectGatt SecurityException — BLUETOOTH_CONNECT missing?", e)
        }
    }

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val device = result.device
            val name = try { device.name } catch (_: SecurityException) { null } ?: return
            if (!name.startsWith(RFT_NAME_PREFIX)) return

            val address = device.address
            Log.d(TAG, "🎯 Found RFT device: \"$name\" addr=$address rssi=${result.rssi}")
            discoveredDevices[address] = device

            if (listenersAttached) {
                emit("onRFTPairedChanged", Arguments.createMap().apply {
                    putBoolean("paired", false)
                    putString("source", "ble")
                    putBoolean("scanning", true)
                    putMap("discovered", Arguments.createMap().apply {
                        putString("name", name)
                        putString("id", address)
                    })
                })
            }
        }

        override fun onScanFailed(errorCode: Int) {
            Log.e(TAG, "BLE scan failed — errorCode=$errorCode")
            isScanning = false
        }
    }

    private val gattCallback = object : BluetoothGattCallback() {

        override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
            val name = try { gatt.device.name ?: gatt.device.address } catch (_: SecurityException) { gatt.device.address }
            when (newState) {
                BluetoothProfile.STATE_CONNECTED -> {
                    Log.d(TAG, "✅ BLE connected: $name")
                    isBLEConnected = true
                    if (listenersAttached) {
                        emit("onRFTPairedChanged", Arguments.createMap().apply {
                            putBoolean("paired", true)
                            putString("source", "ble")
                            putBoolean("scanning", false)
                            putMap("device", Arguments.createMap().apply {
                                putString("name", name)
                                putString("id", gatt.device.address)
                            })
                        })
                    }
                    try { gatt.discoverServices() } catch (e: SecurityException) {
                        Log.e(TAG, "discoverServices SecurityException", e)
                    }
                }

                BluetoothProfile.STATE_DISCONNECTED -> {
                    Log.d(TAG, "🔌 BLE disconnected: $name (status=$status)")
                    isBLEConnected = false
                    iasAlertChar = null
                    if (listenersAttached) {
                        emit("onRFTPairedChanged", Arguments.createMap().apply {
                            putBoolean("paired", false)
                            putString("source", "ble")
                            putBoolean("scanning", false)
                        })
                    }
                    // Auto-reconnect only if this wasn't a user-initiated unpair
                    val savedAddress = connectedDeviceAddress
                    if (savedAddress != null) {
                        Log.d(TAG, "🔄 Reconnecting to $name…")
                        try { gatt.connect() } catch (e: SecurityException) {
                            Log.e(TAG, "reconnect SecurityException", e)
                        }
                    } else {
                        Log.d(TAG, "🚫 User unpaired — not reconnecting")
                        try { gatt.close() } catch (_: Exception) {}
                        bleGatt = null
                    }
                }
            }
        }

        override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                Log.w(TAG, "Service discovery failed — status=$status")
                return
            }
            val services = gatt.services
            Log.d(TAG, "📋 Services on \"${try { gatt.device.name } catch (_: SecurityException) { gatt.device.address }}\" (${services.size} total):")
            for (svc in services) {
                val isTarget = svc.uuid == RFT_SERVICE_UUID
                Log.d(TAG, "   • ${svc.uuid}${if (isTarget) " ← TARGET" else ""}")
            }

            // Subscribe to RFT button char + IAS + battery
            for (svc in services) {
                when (svc.uuid) {
                    RFT_SERVICE_UUID -> {
                        Log.d(TAG, "✅ Found RFT service — discovering characteristics")
                        subscribeToChar(gatt, svc, RFT_BUTTON_CHAR_UUID)
                    }
                    IAS_SERVICE_UUID -> {
                        // Store IAS alert char so we can write 0x00 after press
                        svc.getCharacteristic(IAS_ALERT_CHAR_UUID)?.let {
                            iasAlertChar = it
                            Log.d(TAG, "💾 Stored IAS alert char (0x2A06)")
                        }
                    }
                    BATT_SERVICE_UUID -> {
                        svc.getCharacteristic(BATT_LEVEL_CHAR_UUID)?.let { char ->
                            Log.d(TAG, "🔋 Found Battery Level char (0x2A19)")
                            try {
                                if (char.properties and BluetoothGattCharacteristic.PROPERTY_READ != 0) {
                                    gatt.readCharacteristic(char)
                                }
                                if (char.properties and (BluetoothGattCharacteristic.PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0) {
                                    subscribeToChar(gatt, svc, BATT_LEVEL_CHAR_UUID)
                                }
                            } catch (e: SecurityException) {
                                Log.e(TAG, "Battery char SecurityException", e)
                            }
                        }
                    }
                }
            }
            if (services.none { it.uuid == RFT_SERVICE_UUID }) {
                Log.w(TAG, "⚠️ Target RFT service NOT found on device")
            }
        }

        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic
        ) {
            handleCharacteristicValue(characteristic.uuid, characteristic.value)
        }

        // Android 13+ API
        override fun onCharacteristicChanged(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray
        ) {
            handleCharacteristicValue(characteristic.uuid, value)
        }

        @Suppress("DEPRECATION")
        override fun onCharacteristicRead(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            status: Int
        ) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                handleCharacteristicValue(characteristic.uuid, characteristic.value)
            }
        }

        // Android 13+ API
        override fun onCharacteristicRead(
            gatt: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray,
            status: Int
        ) {
            if (status == BluetoothGatt.GATT_SUCCESS) {
                handleCharacteristicValue(characteristic.uuid, value)
            }
        }

        override fun onDescriptorWrite(
            gatt: BluetoothGatt,
            descriptor: BluetoothGattDescriptor,
            status: Int
        ) {
            val result = if (status == BluetoothGatt.GATT_SUCCESS) "✅" else "⚠️ failed status=$status"
            Log.d(TAG, "CCCD write $result for ${descriptor.characteristic.uuid}")
        }
    }

    @Suppress("DEPRECATION")
    private fun subscribeToChar(gatt: BluetoothGatt, service: BluetoothGattService, charUuid: UUID) {
        val char = service.getCharacteristic(charUuid) ?: run {
            Log.w(TAG, "subscribeToChar: char $charUuid not found in service ${service.uuid}")
            return
        }
        val props = char.properties
        val propList = buildList {
            if (props and BluetoothGattCharacteristic.PROPERTY_READ != 0) add("read")
            if (props and BluetoothGattCharacteristic.PROPERTY_WRITE != 0) add("write")
            if (props and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0) add("writeNoResp")
            if (props and BluetoothGattCharacteristic.PROPERTY_NOTIFY != 0) add("notify")
            if (props and BluetoothGattCharacteristic.PROPERTY_INDICATE != 0) add("indicate")
        }
        val isTarget = charUuid == RFT_BUTTON_CHAR_UUID
        Log.d(TAG, "   • $charUuid [${propList.joinToString()}]${if (isTarget) " ← TARGET CHAR" else ""}")

        val canNotify = props and (BluetoothGattCharacteristic.PROPERTY_NOTIFY or BluetoothGattCharacteristic.PROPERTY_INDICATE) != 0
        if (!canNotify) {
            Log.w(TAG, "Char $charUuid has no notify/indicate — skipping subscription")
            return
        }
        try {
            gatt.setCharacteristicNotification(char, true)
            val cccd = char.getDescriptor(CCCD_UUID)
            if (cccd != null) {
                val value = if (props and BluetoothGattCharacteristic.PROPERTY_INDICATE != 0)
                    BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
                else
                    BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
                cccd.value = value
                gatt.writeDescriptor(cccd)
                Log.d(TAG, "🔔 Subscribed to $charUuid")
            } else {
                Log.w(TAG, "No CCCD descriptor on $charUuid")
            }
        } catch (e: SecurityException) {
            Log.e(TAG, "subscribeToChar SecurityException for $charUuid", e)
        }
    }

    private fun handleCharacteristicValue(uuid: UUID, value: ByteArray?) {
        val raw = value?.joinToString(" ") { "0x%02X".format(it) } ?: "(nil)"
        Log.d(TAG, "📥 Data — char: $uuid | bytes(${value?.size ?: 0}): $raw")

        // Battery Level (0x2A19) — single byte 0–100
        if (uuid == BATT_LEVEL_CHAR_UUID) {
            val level = value?.firstOrNull()?.toInt()?.and(0xFF) ?: return
            bleBatteryLevel = level
            Log.d(TAG, "🔋 Battery level: $level%")
            if (listenersAttached) {
                emit("onRFTPairedChanged", Arguments.createMap().apply {
                    putString("source", "ble")
                    putInt("battery", level)
                })
            }
            return
        }

        // RFT button characteristic — parse alert level (byte array reversed, last byte = level)
        if (uuid == RFT_BUTTON_CHAR_UUID) {
            var alertLevel: Int? = null
            if (!value.isNullOrEmpty()) {
                val alertByte = value.last().toInt().and(0xFF)
                val label = when (alertByte) {
                    0 -> "0 = No Alert"
                    1 -> "1 = Mild / Assistance"
                    2 -> "2 = High / Crisis"
                    else -> "$alertByte = Unknown"
                }
                Log.d(TAG, "🚨 Button press — alertLevel: $label")
                alertLevel = alertByte
            } else {
                Log.w(TAG, "⚠️ Button press received but value is empty")
            }

            Log.d(TAG, "🔁 Firing to JS — source: ble, alertLevel: $alertLevel")
            fireButtonPress("ble", alertLevel)

            // Write 0x00 to IAS Alert Level char (0x2A06) 2 seconds after press to clear incident
            val gatt = bleGatt
            val iasChar = iasAlertChar
            if (gatt != null && iasChar != null) {
                mainHandler.postDelayed({
                    try {
                        @Suppress("DEPRECATION")
                        iasChar.value = byteArrayOf(0x00)
                        val writeType = if (iasChar.properties and BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE != 0)
                            BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE
                        else
                            BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
                        iasChar.writeType = writeType
                        @Suppress("DEPRECATION")
                        gatt.writeCharacteristic(iasChar)
                        Log.d(TAG, "✍️ Wrote 0x00 (No Alert) to 0x2A06 — incident cleared")
                    } catch (e: SecurityException) {
                        Log.e(TAG, "writeCharacteristic SecurityException", e)
                    }
                }, 2000L)
            } else {
                Log.w(TAG, "⚠️ Cannot send 0x00 — gatt or IAS char not available")
            }
        }
    }

    // ── Shared press emitter ─────────────────────────────────────────────────

    private fun fireButtonPress(source: String, alertLevel: Int?) {
        if (!listenersAttached) {
            pendingPress = true
            return
        }
        emit("onRFTButtonPress", Arguments.createMap().apply {
            putString("source", source)
            alertLevel?.let { putInt("alertLevel", it) }
        })
    }

    // ── On-demand status refresh (called from SettingsScreen on mount) ────────

    @ReactMethod
    fun getBLEStatus() {
        if (!listenersAttached) return
        if (isBLEConnected && bleGatt != null) {
            val name = try { bleGatt!!.device.name ?: "RFT Device" } catch (_: SecurityException) { "RFT Device" }
            val addr = try { bleGatt!!.device.address } catch (_: SecurityException) { "" }
            emit("onRFTPairedChanged", Arguments.createMap().apply {
                putBoolean("paired", true)
                putString("source", "ble")
                putBoolean("scanning", false)
                putMap("device", Arguments.createMap().apply {
                    putString("name", name)
                    putString("id", addr)
                })
                bleBatteryLevel?.let { putInt("battery", it) }
            })
        } else {
            emit("onRFTPairedChanged", Arguments.createMap().apply {
                putBoolean("paired", false)
                putString("source", "ble")
                putBoolean("scanning", isScanning)
            })
        }
    }

    // ── React Native event emitter boilerplate ───────────────────────────────

    @ReactMethod
    fun addListener(eventName: String) {
        Log.d(TAG, "addListener('$eventName')")
        listenersAttached = true
        emitSensynePairedState()
        // Re-emit current BLE state so screens that (re-)mount get live status immediately
        if (isBLEConnected && bleGatt != null) {
            val name = try { bleGatt!!.device.name ?: "RFT Device" } catch (_: SecurityException) { "RFT Device" }
            val addr = try { bleGatt!!.device.address } catch (_: SecurityException) { "" }
            emit("onRFTPairedChanged", Arguments.createMap().apply {
                putBoolean("paired", true)
                putString("source", "ble")
                putBoolean("scanning", false)
                putMap("device", Arguments.createMap().apply {
                    putString("name", name)
                    putString("id", addr)
                })
                bleBatteryLevel?.let { putInt("battery", it) }
            })
        } else {
            emit("onRFTPairedChanged", Arguments.createMap().apply {
                putBoolean("paired", false)
                putString("source", "ble")
                putBoolean("scanning", false)
            })
        }
        if (pendingPress) {
            pendingPress = false
            emit("onRFTButtonPress", Arguments.createMap().apply {
                putString("source", "unknown")
            })
        }
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        Log.d(TAG, "removeListeners($count)")
        listenersAttached = false
    }

    private fun emit(name: String, params: WritableMap?) {
        reactContext
            .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
            .emit(name, params)
    }
}
