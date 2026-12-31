package com.simple_talk.app

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.View
import android.view.WindowManager
import android.widget.ImageView
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

/**
 * Full-screen ring over the lock screen. The notification plays the sound, so
 * this screen only shows the caller and the two buttons.
 */
class IncomingCallActivity : AppCompatActivity() {
    private val handler = Handler(Looper.getMainLooper())
    private var callId: String? = null
    private var ringing: Map<String, String>? = null
    private val timeout = Runnable { IncomingCallNotifier.dismiss(this, callId) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        showOverLockScreen()
        setContentView(R.layout.activity_incoming_call)
        showing = this
        bind(intent)
    }

    /** Reaching this point is the only proof that the screen really opened. */
    override fun onResume() {
        super.onResume()
        ringing?.let { IncomingCallApi.confirm(it, true) }
        ringing = null
    }

    @Deprecated("Accept and Decline are the only ways to leave the ring")
    override fun onBackPressed() {
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        bind(intent)
    }

    override fun onDestroy() {
        handler.removeCallbacks(timeout)
        if (showing === this) showing = null
        super.onDestroy()
    }

    private fun bind(intent: Intent?) {
        val data = IncomingCallNotifier.readCallExtras(intent)
        val id = data["call_id"]
        val deadline = data[IncomingCallNotifier.KEY_DEADLINE]?.toLongOrNull() ?: 0L
        val remaining = deadline - SystemClock.elapsedRealtime()
        // The call can end between the notification and this screen opening.
        if (id.isNullOrEmpty() || remaining <= 0 || IncomingCallNotifier.isFinished(id)) {
            finishAndRemoveTask()
            return
        }
        if (callId != id) ringing = data
        callId = id
        if (intent?.action == IncomingCallNotifier.ACTION_ACCEPT) {
            accept(data)
            return
        }

        val name = data["caller_name"]?.takeIf { it.isNotBlank() } ?: "Someone"
        val video = IncomingCallNotifier.isVideo(data)
        findViewById<TextView>(R.id.caller_name).text = name
        findViewById<TextView>(R.id.caller_initial).text =
            name.trim().take(1).uppercase()
        findViewById<TextView>(R.id.call_kind).text =
            if (video) "Incoming video call" else "Incoming audio call"
        findViewById<ImageView>(R.id.btn_accept).setImageResource(
            if (video) R.drawable.ic_call_video else R.drawable.ic_call_accept
        )
        findViewById<View>(R.id.btn_decline).setOnClickListener { decline(data) }
        findViewById<View>(R.id.btn_accept).setOnClickListener { accept(data) }
        handler.removeCallbacks(timeout)
        handler.postDelayed(timeout, remaining)
    }

    private fun accept(data: Map<String, String>) {
        if (!IncomingCallNotifier.isTest(data)) {
            IncomingCallLaunchStore.set(data, "accept")
            IncomingCallAppState.onAccepted()
        }
        startActivity(
            Intent(this, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or
                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                    Intent.FLAG_ACTIVITY_SINGLE_TOP
            }
        )
        IncomingCallNotifier.dismiss(this, data["call_id"])
    }

    private fun decline(data: Map<String, String>) {
        sendBroadcast(IncomingCallNotifier.declineIntent(this, data))
        IncomingCallNotifier.dismiss(this, data["call_id"])
    }

    private fun showOverLockScreen() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    companion object {
        @Volatile
        private var showing: IncomingCallActivity? = null

        fun finishIfShowing(callId: String) {
            val activity = showing ?: return
            activity.runOnUiThread {
                if (activity.callId == callId && !activity.isFinishing) {
                    activity.finishAndRemoveTask()
                }
            }
        }
    }
}
