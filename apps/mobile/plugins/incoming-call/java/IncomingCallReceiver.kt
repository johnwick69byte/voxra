package com.simple_talk.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import java.util.concurrent.atomic.AtomicBoolean

/** Declines from the notification or the call screen, without opening the app. */
class IncomingCallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != IncomingCallNotifier.ACTION_DECLINE) return
        val data = IncomingCallNotifier.readCallExtras(intent)
        IncomingCallNotifier.dismiss(context, data["call_id"])

        // goAsync keeps the process alive until the server knows. Otherwise the
        // caller could keep hearing the ring after a decline.
        val pending = goAsync()
        val closed = AtomicBoolean(false)
        val close = { if (closed.compareAndSet(false, true)) pending.finish() }
        // Android allows a foreground broadcast 10 seconds.
        Handler(Looper.getMainLooper()).postDelayed({ close() }, 9_000)
        IncomingCallRejector.reject(data) { close() }
    }
}
