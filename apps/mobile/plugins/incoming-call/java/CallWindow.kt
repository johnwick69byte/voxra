package com.simple_talk.app

import android.app.Activity
import android.app.Application
import android.app.PictureInPictureParams
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import android.util.Rational
import androidx.activity.ComponentActivity
import java.lang.ref.WeakReference

/**
 * The window side of a live call: picture-in-picture, the screen turning off at
 * the ear, and telling JS whether the app can still be seen.
 *
 * JS cannot work the last part out alone. In picture-in-picture the activity is
 * paused, which React Native reports as "background", although the video is
 * still on screen.
 */
object CallWindow : Application.ActivityLifecycleCallbacks {
    private const val TAG = "CallWindow"

    private val handler = Handler(Looper.getMainLooper())
    private var main: WeakReference<Activity>? = null
    private var pipAllowed = false
    private var proximityLock: PowerManager.WakeLock? = null

    @Volatile
    private var visible = false

    @Volatile
    private var inPip = false

    /** Called on the main thread with (visible, inPip). */
    @Volatile
    var listener: ((Boolean, Boolean) -> Unit)? = null

    fun install(application: Application) {
        application.registerActivityLifecycleCallbacks(this)
    }

    fun pipSupported(context: Context): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    /** While true, leaving the app shrinks it to a floating window. */
    fun setPipAllowed(allowed: Boolean) {
        handler.post {
            pipAllowed = allowed
            val activity = main?.get() ?: return@post
            applyPipParams(activity)
            // The call is over: a floating window of a normal screen is useless.
            if (!allowed && inPip) activity.moveTaskToBack(true)
        }
    }

    /** Turns the screen off while the phone is held to the ear. */
    fun setProximity(context: Context, enabled: Boolean) {
        val app = context.applicationContext
        handler.post {
            try {
                if (!enabled) {
                    proximityLock?.let { if (it.isHeld) it.release() }
                    proximityLock = null
                    return@post
                }
                if (proximityLock != null) return@post
                val power = app.getSystemService(Context.POWER_SERVICE) as PowerManager
                val level = PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK
                if (!power.isWakeLockLevelSupported(level)) return@post
                proximityLock = power.newWakeLock(level, "simpletalk:call").apply {
                    setReferenceCounted(false)
                    // Upper bound in case JS dies without releasing it.
                    acquire(4 * 60 * 60 * 1000L)
                }
            } catch (e: RuntimeException) {
                Log.w(TAG, "proximity lock failed", e)
            }
        }
    }

    fun hasBluetoothAudio(context: Context): Boolean {
        val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        return audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
            it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO ||
                (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                    it.type == AudioDeviceInfo.TYPE_BLE_HEADSET)
        }
    }

    private fun canPip(activity: Activity) = pipAllowed && pipSupported(activity)

    private fun pipParams(): PictureInPictureParams? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        val builder = PictureInPictureParams.Builder().setAspectRatio(Rational(9, 16))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) builder.setAutoEnterEnabled(pipAllowed)
        return builder.build()
    }

    private fun applyPipParams(activity: Activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || !pipSupported(activity)) return
        try {
            pipParams()?.let { activity.setPictureInPictureParams(it) }
        } catch (e: RuntimeException) {
            Log.w(TAG, "pip params rejected", e)
        }
    }

    /** Android 12+ enters by itself. Older versions have to be asked. */
    private fun onUserLeave(activity: Activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O ||
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S ||
            !canPip(activity)
        ) return
        try {
            pipParams()?.let { activity.enterPictureInPictureMode(it) }
        } catch (e: RuntimeException) {
            Log.w(TAG, "could not enter pip", e)
        }
    }

    private fun update(nowVisible: Boolean, nowInPip: Boolean) {
        if (visible == nowVisible && inPip == nowInPip) return
        visible = nowVisible
        inPip = nowInPip
        listener?.invoke(nowVisible, nowInPip)
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
        if (activity !is MainActivity) return
        main = WeakReference(activity)
        val host = activity as? ComponentActivity ?: return
        host.addOnPictureInPictureModeChangedListener { update(visible, it.isInPictureInPictureMode) }
        host.addOnUserLeaveHintListener { onUserLeave(activity) }
        applyPipParams(activity)
    }

    override fun onActivityStarted(activity: Activity) {
        if (activity is MainActivity) update(true, inPip)
    }

    // Closing the floating window stops the activity, so this covers that too.
    override fun onActivityStopped(activity: Activity) {
        if (activity is MainActivity) update(false, false)
    }

    override fun onActivityDestroyed(activity: Activity) {
        if (activity is MainActivity && main?.get() === activity) main = null
    }

    override fun onActivityResumed(activity: Activity) {}

    override fun onActivityPaused(activity: Activity) {}

    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
}
