package com.nexusrajan.sbge

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.core.content.ContextCompat

class MainActivity : ComponentActivity() {
    private lateinit var api: Api

    private val permLauncher = registerForActivityResult(RequestMultiplePermissions()) {
        if (hasLocation()) startLocation()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        api = Api(this)
        setContent { AppRoot(api, onSignedIn = ::ensureTracking, onSignedOut = ::stopLocation) }
    }

    private fun hasLocation() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** Ask for location (+ notifications on Android 13+), then start the background tracker. */
    private fun ensureTracking() {
        if (hasLocation()) { startLocation(); return }
        val perms = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        if (Build.VERSION.SDK_INT >= 33) perms += Manifest.permission.POST_NOTIFICATIONS
        permLauncher.launch(perms.toTypedArray())
    }

    private fun startLocation() =
        ContextCompat.startForegroundService(this, Intent(this, LocationService::class.java))

    private fun stopLocation() {
        stopService(Intent(this, LocationService::class.java))
    }
}
