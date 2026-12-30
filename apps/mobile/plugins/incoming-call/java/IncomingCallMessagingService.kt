package com.simple_talk.app

import com.google.firebase.messaging.RemoteMessage
import io.invertase.firebase.messaging.ReactNativeFirebaseMessagingService

/**
 * Replaces the stock Firebase messaging service so a killed app still gets a
 * lock-screen call. Rings are left to JS only when the in-app screen can show
 * them. The stock service's onMessageReceived is a no-op; JS delivery stays on
 * the Firebase receiver.
 */
class IncomingCallMessagingService : ReactNativeFirebaseMessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val data = remoteMessage.data
        when (data["type"]) {
            "call_cancel" -> data["call_id"]?.let { IncomingCallNotifier.dismiss(this, it) }
            "incoming_call" -> {
                if (!IncomingCallAppState.canRingInApp()) {
                    IncomingCallNotifier.show(this, data, remoteMessage.sentTime)
                }
            }
        }
        super.onMessageReceived(remoteMessage)
    }
}
