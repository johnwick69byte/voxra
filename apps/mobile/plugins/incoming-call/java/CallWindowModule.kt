package com.simple_talk.app

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class CallWindowModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    override fun getName(): String = "CallWindow"

    override fun initialize() {
        super.initialize()
        CallWindow.listener = { visible, inPip ->
            if (reactContext.hasActiveReactInstance()) {
                reactContext.emitDeviceEvent(
                    "callWindowChanged",
                    Arguments.createMap().apply {
                        putBoolean("visible", visible)
                        putBoolean("pip", inPip)
                    }
                )
            }
        }
    }

    override fun invalidate() {
        CallWindow.listener = null
        CallWindow.setPipAllowed(false)
        CallWindow.setProximity(reactContext, false)
        super.invalidate()
    }

    @ReactMethod
    fun setPipAllowed(allowed: Boolean) {
        CallWindow.setPipAllowed(allowed)
    }

    @ReactMethod
    fun setProximity(enabled: Boolean) {
        CallWindow.setProximity(reactContext, enabled)
    }

    @ReactMethod
    fun hasBluetoothAudio(promise: Promise) {
        promise.resolve(CallWindow.hasBluetoothAudio(reactContext))
    }

    // Required by NativeEventEmitter.
    @ReactMethod
    fun addListener(eventName: String) {}

    @ReactMethod
    fun removeListeners(count: Double) {}
}
