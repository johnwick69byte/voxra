package com.simple_talk.app

import android.util.Log
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

object IncomingCallRejector {
    private const val DEFAULT_API = "https://voxra-dkfe.onrender.com/api"
    private const val ATTEMPTS = 2

    fun reject(data: Map<String, String>, done: () -> Unit) {
        val callId = data["call_id"]
        val token = data["decline_token"]
        if (callId.isNullOrEmpty() || token.isNullOrEmpty()) {
            done()
            return
        }
        // A server without BACKEND_URL sends its localhost default.
        val base = (data["api_base"]?.takeIf { it.startsWith("https://") } ?: DEFAULT_API).trimEnd('/')
        Thread {
            try {
                for (attempt in 1..ATTEMPTS) {
                    if (post("$base/calls/$callId/reject-token", token)) break
                }
            } finally {
                done()
            }
        }.start()
    }

    private fun post(url: String, token: String): Boolean {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(url).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                doOutput = true
                connectTimeout = 4000
                readTimeout = 4000
            }
            val body = JSONObject().put("decline_token", token).toString()
            connection.outputStream.use { it.write(body.toByteArray()) }
            // A 4xx will not change on a retry; only server errors might.
            connection.responseCode < 500
        } catch (error: Exception) {
            Log.w("IncomingCall", "decline failed", error)
            false
        } finally {
            connection?.disconnect()
        }
    }
}
