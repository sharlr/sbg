package com.nexusrajan.sbge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat

/** Restarts the location service after a reboot or after the app is swiped away, if the employee is signed in. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (Api(context).slug.isNotEmpty()) {
            ContextCompat.startForegroundService(context, Intent(context, LocationService::class.java))
        }
    }
}
