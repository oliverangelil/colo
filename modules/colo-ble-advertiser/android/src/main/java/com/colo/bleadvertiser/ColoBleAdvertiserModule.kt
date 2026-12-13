package com.colo.bleadvertiser

import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.Context
import android.os.ParcelUuid
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ColoBleAdvertiserModule : Module() {
  private val serviceUuid = ParcelUuid.fromString("0000c010-0000-1000-8000-00805f9b34fb")
  private var advertiser: BluetoothLeAdvertiser? = null
  private var activeCallback: AdvertiseCallback? = null

  private fun hexToBytes(hex: String): ByteArray {
    val clean = hex.trim()
    val len = clean.length
    val data = ByteArray(len / 2)
    var i = 0
    while (i < len - 1) {
      data[i / 2] = ((Character.digit(clean[i], 16) shl 4) + Character.digit(clean[i + 1], 16)).toByte()
      i += 2
    }
    return data
  }

  @SuppressLint("MissingPermission")
  private fun stopInternal() {
    val cb = activeCallback
    val adv = advertiser
    if (cb != null && adv != null) {
      try {
        adv.stopAdvertising(cb)
      } catch (_: Throwable) {
      }
    }
    activeCallback = null
  }

  @SuppressLint("MissingPermission")
  override fun definition() = ModuleDefinition {
    Name("ColoBleAdvertiser")

    AsyncFunction("startAdvertising") { tokenHex: String ->
      stopInternal()

      val context = appContext.reactContext
        ?: throw IllegalStateException("React context unavailable")
      val btManager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
      val adapter = btManager?.adapter
      val bleAdv = adapter?.bluetoothLeAdvertiser
        ?: throw IllegalStateException("BLE advertising not supported or Bluetooth is off")

      advertiser = bleAdv
      val tokenBytes = hexToBytes(tokenHex)

      val settings = AdvertiseSettings.Builder()
        .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
        .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_MEDIUM)
        .setConnectable(false)
        .build()

      val primaryData = AdvertiseData.Builder()
        .setIncludeDeviceName(false)
        .addServiceUuid(serviceUuid)
        .build()

      val scanResponse = AdvertiseData.Builder()
        .setIncludeDeviceName(false)
        .addServiceData(serviceUuid, tokenBytes)
        .build()

      val callback = object : AdvertiseCallback() {
        override fun onStartSuccess(settingsInEffect: AdvertiseSettings?) {}
        override fun onStartFailure(errorCode: Int) {}
      }

      activeCallback = callback
      bleAdv.startAdvertising(settings, primaryData, scanResponse, callback)
      true
    }

    AsyncFunction("stopAdvertising") {
      stopInternal()
    }

    OnDestroy {
      stopInternal()
    }
  }
}
