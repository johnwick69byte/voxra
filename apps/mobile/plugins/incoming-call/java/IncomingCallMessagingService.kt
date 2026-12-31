package com.simple_talk.app

import android.content.Intent
import com.google.firebase.messaging.RemoteMessage
import io.invertase.firebase.messaging.ReactNativeFirebaseMessagingService

/**
 * Replaces the stock Firebase messaging service so a killed app still gets a
 * lock-screen call. Rings are left to JS only when the in-app screen can show
 * them. The stock service's onMessageReceived is a no-op; JS delivery stays on
 * the Firebase receiver.
 */
class IncomingCallMessagingService : ReactNativeFirebaseMessagingService() {
    /**
     * Firebase draws a message that has a notification part by itself and never
     * calls onMessageReceived. The backup ring is such a message, so take calls
     * out first: the call screen is better than a plain notification.
     */
    override fun handleIntent(intent: Intent) {
        val type = intent.getStringExtra("type")
        val extras = intent.extras
        if (extras != null && (type == "incoming_call" || type == "call_cancel")) {
            onMessageReceived(RemoteMessage(extras))
            return
        }
        super.handleIntent(intent)
    }

    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val data = remoteMessage.data
        when (data["type"]) {
            "call_cancel" -> data["call_id"]?.let { IncomingCallNotifier.dismiss(this, it) }
            "incoming_call" -> IncomingCallNotifier.onRing(this, data, remoteMessage.sentTime)
        }
        super.onMessageReceived(remoteMessage)
    }
}
