package com.simple_talk.app

import android.app.ActivityManager
import android.app.AppOpsManager
import android.app.NotificationManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Process
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat

/**
 * The phone settings that decide whether a call can ring and fill the screen.
 *
 * Xiaomi, Oppo, Vivo and others add switches of their own, off by default, that
 * the normal Android permissions say nothing about.
 */
object CallAlertSettings {
    // Xiaomi's own app-op numbers. Android has no public name for them.
    private const val MIUI_SHOW_WHEN_LOCKED = 10020
    private const val MIUI_BACKGROUND_START = 10021

    private val brand = "${Build.MANUFACTURER} ${Build.BRAND}".lowercase()
    val isXiaomi = listOf("xiaomi", "redmi", "poco").any { it in brand }

    val isVivo = listOf("vivo", "iqoo").any { it in brand }

    /** Brands that stop closed apps from receiving calls until allowed. */
    val needsAutostart = isXiaomi ||
        listOf("oppo", "realme", "oneplus", "vivo", "iqoo", "huawei", "honor").any { it in brand }

    fun notificationsOn(context: Context): Boolean {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = manager.getNotificationChannel(IncomingCallNotifier.CHANNEL_ID) ?: return true
        return channel.importance >= NotificationManager.IMPORTANCE_HIGH
    }

    fun backgroundRestricted(context: Context): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
        val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        return manager.isBackgroundRestricted
    }

    /** Null when the phone does not say. */
    fun showsOnLockScreen(context: Context): Boolean? = miuiOp(context, MIUI_SHOW_WHEN_LOCKED)

    fun opensFromBackground(context: Context): Boolean? = miuiOp(context, MIUI_BACKGROUND_START)

    private fun miuiOp(context: Context, op: Int): Boolean? {
        if (!isXiaomi) return null
        return try {
            val manager = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
            val check = AppOpsManager::class.java.getMethod(
                "checkOpNoThrow",
                Int::class.javaPrimitiveType,
                Int::class.javaPrimitiveType,
                String::class.java
            )
            check.invoke(manager, op, Process.myUid(), context.packageName) == AppOpsManager.MODE_ALLOWED
        } catch (_: Exception) {
            null
        }
    }

    /** Opens the closest settings page this phone has. */
    fun open(context: Context, setting: String) {
        val pkg = context.packageName
        val candidates = when (setting) {
            "notifications" -> listOf(
                Intent("android.settings.APP_NOTIFICATION_SETTINGS")
                    .putExtra("android.provider.extra.APP_PACKAGE", pkg)
            )
            "full_screen" -> listOf(
                Intent("android.settings.MANAGE_APP_USE_FULL_SCREEN_INTENT", Uri.parse("package:$pkg"))
            )
            "brand_permissions" -> listOf(
                Intent("miui.intent.action.APP_PERM_EDITOR")
                    .setClassName(
                        "com.miui.securitycenter",
                        "com.miui.permcenter.permissions.PermissionsEditorActivity"
                    )
                    .putExtra("extra_pkgname", pkg),
                Intent("miui.intent.action.APP_PERM_EDITOR").putExtra("extra_pkgname", pkg),
                Intent()
                    .setClassName(
                        "com.vivo.permissionmanager",
                        "com.vivo.permissionmanager.activity.SoftPermissionDetailActivity"
                    )
                    .putExtra("packagename", pkg)
            )
            "autostart" -> AUTOSTART_PAGES.map { (app, page) ->
                Intent().setComponent(ComponentName(app, page))
            }
            else -> emptyList()
        } + Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$pkg"))

        for (intent in candidates) {
            try {
                context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return
            } catch (_: Exception) {
                // Not on this phone, or not open to other apps. Try the next.
            }
        }
    }

    private val AUTOSTART_PAGES = listOf(
        "com.miui.securitycenter" to "com.miui.permcenter.autostart.AutoStartManagementActivity",
        "com.coloros.safecenter" to "com.coloros.safecenter.permission.startup.StartupAppListActivity",
        "com.coloros.safecenter" to "com.coloros.safecenter.startupapp.StartupAppListActivity",
        "com.oppo.safe" to "com.oppo.safe.permission.startup.StartupAppListActivity",
        "com.vivo.permissionmanager" to "com.vivo.permissionmanager.activity.BgStartUpManagerActivity",
        "com.iqoo.secure" to "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager",
        "com.huawei.systemmanager" to
            "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"
    )
}
