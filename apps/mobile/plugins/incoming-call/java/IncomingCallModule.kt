package com.simple_talk.app

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

class IncomingCallModule(reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {
    override fun getName(): String = "IncomingCallLaunch"

    @ReactMethod
    fun consume(promise: Promise) {
        promise.resolve(IncomingCallLaunchStore.consume())
    }

    /** A null call id dismisses whichever call is ringing. */
    @ReactMethod
    fun dismiss(callId: String?) {
        IncomingCallNotifier.dismiss(reactApplicationContext, callId)
    }

    @ReactMethod
    fun setReady(ready: Boolean) {
        IncomingCallAppState.setJsReady(ready)
    }

    @ReactMethod
    fun setInCall(inCall: Boolean) {
        IncomingCallAppState.setInCall(inCall)
    }

    /** A ring that arrived over the socket while the app is not on screen. */
    @ReactMethod
    fun ring(call: ReadableMap) {
        val data = mutableMapOf<String, String>()
        for ((key, value) in call.entryIterator) {
            if (value is String) data[key] = value
        }
        IncomingCallNotifier.onRing(reactApplicationContext, data, 0)
    }

    /** Unknown switches are left out of the result. */
    @ReactMethod
    fun getAlertStatus(promise: Promise) {
        val context = reactApplicationContext
        promise.resolve(
            Arguments.createMap().apply {
                putBoolean("notifications", CallAlertSettings.notificationsOn(context))
                putBoolean("fullScreen", IncomingCallNotifier.canUseFullScreen(context))
                putBoolean("backgroundRestricted", CallAlertSettings.backgroundRestricted(context))
                putBoolean("xiaomi", CallAlertSettings.isXiaomi)
                putBoolean("vivo", CallAlertSettings.isVivo)
                putBoolean("needsAutostart", CallAlertSettings.needsAutostart)
                CallAlertSettings.showsOnLockScreen(context)?.let { putBoolean("lockScreen", it) }
                CallAlertSettings.opensFromBackground(context)?.let { putBoolean("popups", it) }
            }
        )
    }

    @ReactMethod
    fun openAlertSetting(setting: String) {
        CallAlertSettings.open(reactApplicationContext, setting)
    }
}
