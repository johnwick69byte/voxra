package com.simple_talk.app

import android.app.KeyguardManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person

/**
 * The ring outside the app.
 *
 * One notification owns the sound, vibration and timeout. Android opens
 * IncomingCallActivity from it when the phone is locked or the screen is off,
 * and shows it as a call banner when the phone is in use.
 */
object IncomingCallNotifier {
    // Android freezes a channel's sound at creation. v2 rang once at
    // notification volume; v3 uses the ringtone stream.
    const val CHANNEL_ID = "incoming_calls_v3"
    private const val OLD_CHANNEL_ID = "incoming_calls_v2"
    const val ACTION_ACCEPT = "com.simple_talk.app.INCOMING_ACCEPT"
    const val ACTION_DECLINE = "com.simple_talk.app.INCOMING_DECLINE"
    const val KEY_DEADLINE = "deadline_elapsed"
    private const val EXTRA_PREFIX = "call_"
    private const val DEFAULT_RING_SECONDS = 45L
    private const val MAX_FINISHED = 20

    private var activeCallId: String? = null

    // FCM can deliver a cancel before its ring, or the same ring twice.
    private val finished = LinkedHashSet<String>()

    fun isTest(data: Map<String, String>): Boolean = data["test"] == "1"

    /** A ring reached this phone, by push or by the app's live connection. */
    fun onRing(context: Context, data: Map<String, String>, sentTime: Long) {
        // A test always uses this path, because this path is what it tests.
        if (IncomingCallAppState.canRingInApp() && !isTest(data)) {
            IncomingCallApi.confirm(data, false)
            return
        }
        if (show(context, data, sentTime)) IncomingCallApi.confirm(data, false)
    }

    /** False when nothing new was shown. */
    @Synchronized
    fun show(context: Context, data: Map<String, String>, sentTime: Long): Boolean {
        val callId = data["call_id"]
        if (callId.isNullOrEmpty() || callId in finished || callId == activeCallId) return false
        val remaining = remainingMs(data, sentTime)
        if (remaining <= 0) return false

        activeCallId?.let { dismiss(context, it) }
        activeCallId = callId
        ensureChannel(context)
        val call = data + (KEY_DEADLINE to (SystemClock.elapsedRealtime() + remaining).toString())
        if (!post(context, call, remaining, true) && !post(context, call, remaining, false)) {
            activeCallId = null
            return false
        }
        openOnLockedPhone(context, call)
        return true
    }

    private fun post(
        context: Context,
        call: Map<String, String>,
        remaining: Long,
        callStyle: Boolean
    ): Boolean {
        return try {
            manager(context).notify(
                notificationId(call["call_id"] ?: ""),
                buildNotification(context, call, remaining, callStyle)
            )
            true
        } catch (error: Exception) {
            Log.e("IncomingCall", "could not show the ring, callStyle=$callStyle", error)
            false
        }
    }

    /**
     * Android opens the call screen from the notification. Some phones, Xiaomi
     * among them, ignore that but let an app with their pop-up permission open
     * it itself. Everywhere else Android ignores this second request. The
     * screen also has to light up, or a blocked call screen would leave the
     * notification on a dark phone.
     */
    private fun openOnLockedPhone(context: Context, call: Map<String, String>) {
        val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
        val keyguard = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        if (power.isInteractive && !keyguard.isKeyguardLocked) return
        try {
            if (!power.isInteractive) {
                @Suppress("DEPRECATION")
                power.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
                    "simpletalk:ring"
                ).acquire(10_000)
            }
            context.startActivity(callScreenIntent(context, null, call))
        } catch (error: Exception) {
            Log.w("IncomingCall", "could not open the call screen directly", error)
        }
    }

    /** End the ring everywhere. It cannot come back for this call. */
    @Synchronized
    fun dismiss(context: Context, callId: String?) {
        val id = callId?.takeIf { it.isNotEmpty() } ?: activeCallId ?: return
        finished.add(id)
        if (finished.size > MAX_FINISHED) finished.remove(finished.first())
        manager(context).cancel(notificationId(id))
        // The backup notification, if Firebase drew it.
        manager(context).cancel(id, 0)
        if (id == activeCallId) activeCallId = null
        IncomingCallActivity.finishIfShowing(id)
    }

    @Synchronized
    fun isFinished(callId: String): Boolean = callId in finished

    /** Ring time left, allowing for a push that arrived late. */
    fun remainingMs(data: Map<String, String>, sentTime: Long): Long {
        val total = (data["ring_seconds"]?.toLongOrNull() ?: DEFAULT_RING_SECONDS) * 1000
        val age = System.currentTimeMillis() - sentTime
        // Outside this range the phone's clock is wrong, not the push old: FCM
        // drops the message itself once the ring time has passed.
        return if (sentTime > 0 && age in 0 until total) total - age else total
    }

    fun canUseFullScreen(context: Context): Boolean {
        return Build.VERSION.SDK_INT < 34 || manager(context).canUseFullScreenIntent()
    }

    fun buildNotification(
        context: Context,
        data: Map<String, String>,
        remaining: Long,
        callStyle: Boolean = true
    ): Notification {
        val name = data["caller_name"]?.takeIf { it.isNotBlank() } ?: "Someone"
        val video = isVideo(data)
        val open = activityIntent(context, null, data)
        val decline = declinePendingIntent(context, data)
        // Android 12+ ignores an activity started from a receiver, so Accept
        // has to open an activity directly.
        val accept = activityIntent(context, ACTION_ACCEPT, data)
        val builder = NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setColor(0xFF0F766E.toInt())
            .setContentTitle(name)
            .setContentText(if (video) "Incoming video call" else "Incoming audio call")
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setTimeoutAfter(remaining)
            .setContentIntent(open)
            .setFullScreenIntent(open, true)
            .setSound(ringtone(context))
            .setVibrate(VIBRATION)
        if (callStyle) {
            val caller = Person.Builder().setName(name).setImportant(true).build()
            builder.setStyle(
                NotificationCompat.CallStyle.forIncomingCall(caller, decline, accept).setIsVideo(video)
            )
        } else {
            builder.addAction(0, "Decline", decline).addAction(0, "Accept", accept)
        }
        val notification = builder.build()
        // Repeat the sound and vibration until the call is answered or ends.
        notification.flags = notification.flags or Notification.FLAG_INSISTENT
        return notification
    }

    fun isVideo(data: Map<String, String>): Boolean = data["call_type"].equals("VIDEO", true)

    fun declineIntent(context: Context, data: Map<String, String>): Intent {
        return Intent(context, IncomingCallReceiver::class.java).apply {
            action = ACTION_DECLINE
            addFlags(Intent.FLAG_RECEIVER_FOREGROUND)
            putCallExtras(data)
        }
    }

    private fun declinePendingIntent(context: Context, data: Map<String, String>): PendingIntent {
        return PendingIntent.getBroadcast(
            context,
            requestCode(data["call_id"], ACTION_DECLINE),
            declineIntent(context, data),
            pendingFlags()
        )
    }

    private fun activityIntent(
        context: Context,
        action: String?,
        data: Map<String, String>
    ): PendingIntent {
        return PendingIntent.getActivity(
            context,
            requestCode(data["call_id"], action ?: "open"),
            callScreenIntent(context, action, data),
            pendingFlags()
        )
    }

    private fun callScreenIntent(
        context: Context,
        action: String?,
        data: Map<String, String>
    ): Intent {
        return Intent(context, IncomingCallActivity::class.java).apply {
            this.action = action
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putCallExtras(data)
        }
    }

    private fun Intent.putCallExtras(data: Map<String, String>) {
        for ((key, value) in data) {
            putExtra(EXTRA_PREFIX + key, value)
        }
    }

    fun readCallExtras(intent: Intent?): Map<String, String> {
        val extras = intent?.extras ?: return emptyMap()
        val out = linkedMapOf<String, String>()
        for (key in extras.keySet()) {
            if (!key.startsWith(EXTRA_PREFIX)) continue
            val value = extras.getString(key) ?: continue
            out[key.removePrefix(EXTRA_PREFIX)] = value
        }
        return out
    }

    fun ensureChannel(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = manager(context)
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(
            CHANNEL_ID,
            "Incoming Calls",
            NotificationManager.IMPORTANCE_HIGH
        )
        channel.description = "Incoming audio and video calls"
        channel.enableVibration(true)
        channel.vibrationPattern = VIBRATION
        channel.lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        channel.setSound(
            ringtone(context),
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build()
        )
        manager.createNotificationChannel(channel)
        manager.deleteNotificationChannel(OLD_CHANNEL_ID)
    }

    private val VIBRATION = longArrayOf(0, 800, 600, 800, 1200)

    private fun ringtone(context: Context): Uri =
        Uri.parse("android.resource://${context.packageName}/${R.raw.sound_effect}")

    private fun manager(context: Context): NotificationManager {
        return context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    }

    fun notificationId(callId: String): Int = callId.hashCode()

    private fun requestCode(callId: String?, salt: String): Int {
        return (callId ?: "call").hashCode() xor salt.hashCode()
    }

    private fun pendingFlags(): Int {
        return PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    }
}
