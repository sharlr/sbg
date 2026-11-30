package com.nexusrajan.sbge

import android.app.admin.DeviceAdminReceiver
import android.content.ComponentName
import android.content.Context

/** Device administrator: while active, Android blocks uninstalling the app until it is removed. */
class AdminReceiver : DeviceAdminReceiver() {
    override fun onDisableRequested(context: Context, intent: android.content.Intent): CharSequence =
        "Uninstall protection will be turned off."
}

fun adminComponent(ctx: Context) = ComponentName(ctx, AdminReceiver::class.java)
