package com.simple_talk.app

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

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

    @ReactMethod
    fun canUseFullScreen(promise: Promise) {
        promise.resolve(IncomingCallNotifier.canUseFullScreen(reactApplicationContext))
    }

    @ReactMethod
    fun openFullScreenSettings() {
        IncomingCallNotifier.openFullScreenSettings(reactApplicationContext)
    }
}
