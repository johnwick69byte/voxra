package com.simple_talk.app

import android.app.Activity
import android.app.Application
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.WindowManager
import java.lang.ref.WeakReference

/**
 * What the app itself can do about a ring right now.
 *
 * The in-app screen may only own a ring when MainActivity is resumed AND the
 * JS call listeners are attached. Checking process importance alone loses calls
 * while the app is starting, logged out, or partly covered by another window.
 */
object IncomingCallAppState : Application.ActivityLifecycleCallbacks {
    // Time for a cold start to reach the call screen after a lock-screen accept.
    private const val ACCEPT_WINDOW_MS = 60_000L

    private val handler = Handler(Looper.getMainLooper())
    private val closeAcceptWindow = Runnable { setOverLockScreen(false) }
    private var main: WeakReference<Activity>? = null
    private var overLockScreen = false

    @Volatile
    private var mainResumed = false

    @Volatile
    private var jsReady = false

    fun install(application: Application) {
        application.registerActivityLifecycleCallbacks(this)
        IncomingCallNotifier.ensureChannel(application)
    }

    fun canRingInApp(): Boolean = mainResumed && jsReady

    fun setJsReady(ready: Boolean) {
        jsReady = ready
    }

    /** Accept was tapped: let MainActivity open above the lock screen. */
    fun onAccepted() {
        handler.post {
            setOverLockScreen(true)
            handler.postDelayed(closeAcceptWindow, ACCEPT_WINDOW_MS)
        }
    }

    /**
     * True while a received call is on screen. False as soon as it ends, so the
     * rest of the app is never reachable from a locked phone.
     */
    fun setInCall(inCall: Boolean) {
        handler.post { setOverLockScreen(inCall) }
    }

    private fun setOverLockScreen(allowed: Boolean) {
        handler.removeCallbacks(closeAcceptWindow)
        overLockScreen = allowed
        main?.get()?.let { apply(it) }
    }

    private fun apply(activity: Activity) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity.setShowWhenLocked(overLockScreen)
            activity.setTurnScreenOn(overLockScreen)
            return
        }
        @Suppress("DEPRECATION")
        val flags = WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
        if (overLockScreen) activity.window.addFlags(flags) else activity.window.clearFlags(flags)
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
        if (activity !is MainActivity) return
        main = WeakReference(activity)
        apply(activity)
    }

    override fun onActivityResumed(activity: Activity) {
        if (activity is MainActivity) mainResumed = true
    }

    override fun onActivityPaused(activity: Activity) {
        if (activity is MainActivity) mainResumed = false
    }

    override fun onActivityDestroyed(activity: Activity) {
        // A replacement activity can be created before the old one is destroyed.
        if (activity !is MainActivity || main?.get() !== activity) return
        main = null
        jsReady = false
    }

    override fun onActivityStarted(activity: Activity) {}

    override fun onActivityStopped(activity: Activity) {}

    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
}
