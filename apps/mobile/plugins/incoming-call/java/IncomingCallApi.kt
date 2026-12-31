package com.simple_talk.app

import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** The two things a ringing phone tells the server without the app's login. */
object IncomingCallApi {
    private const val DEFAULT_API = "https://voxra-dkfe.onrender.com/api"
    private const val ATTEMPTS = 2

    fun reject(data: Map<String, String>, done: () -> Unit) {
        // The server keeps no call for a test, so there is nothing to decline.
        if (IncomingCallNotifier.isTest(data)) done() else send(data, "reject-token", false, done)
    }

    /** Without this the server sends a second, ordinary notification. */
    fun confirm(data: Map<String, String>, screenShown: Boolean) {
        send(data, "ring-receipt", screenShown) {}
    }

    private fun send(
        data: Map<String, String>,
        path: String,
        screenShown: Boolean,
        done: () -> Unit
    ) {
        val callId = data["call_id"]
        val token = data["decline_token"]
        if (callId.isNullOrEmpty() || token.isNullOrEmpty()) {
            done()
            return
        }
        // A server without BACKEND_URL sends its localhost default.
        val base = (data["api_base"]?.takeIf { it.startsWith("https://") } ?: DEFAULT_API).trimEnd('/')
        val body = JSONObject().put("decline_token", token).put("screen", screenShown).toString()
        Thread {
            try {
                for (attempt in 1..ATTEMPTS) {
                    if (post("$base/calls/$callId/$path", body)) break
                }
            } finally {
                done()
            }
        }.start()
    }

    private fun post(url: String, body: String): Boolean {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 4000
            }
            connection.outputStream.use { it.write(body.toByteArray()) }
            // A 4xx will not change on a retry; only server errors might.
            connection.responseCode < 500
        } catch (error: Exception) {
            Log.w("IncomingCall", "request failed", error)
            false
        } finally {
            connection?.disconnect()
        }
    }
}
