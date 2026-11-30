package com.nexusrajan.sbge

import android.Manifest
import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts.RequestMultiplePermissions
import androidx.activity.result.contract.ActivityResultContracts.RequestPermission
import androidx.activity.result.contract.ActivityResultContracts.StartActivityForResult
import androidx.core.content.ContextCompat

/** SHA-256 of the password to turn off uninstall protection, and of the password required to sign out. No plaintext stored. */
const val UNINSTALL_PASSWORD_SHA256 = "bfd23afc6aac417ab01daaa3a497b8909dcd1bebfdd9a5cdd73e431a29b3a467"
const val SIGNOUT_PASSWORD_SHA256 = "609baf98da10ea7857300357ce1b6ec4cad52b1f0250ba6a8ae41a4493e6ec3d"

fun sha256(s: String): String =
    java.security.MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

class MainActivity : ComponentActivity() {

    private val fgPerms = registerForActivityResult(RequestMultiplePermissions()) {
        if (hasLocation()) { startLocation(); requestBackground(); requestBatteryExemption(); promptDeviceAdmin() }
    }
    private val bgPerm = registerForActivityResult(RequestPermission()) {}
    private val adminLauncher = registerForActivityResult(StartActivityForResult()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { AppRoot(Api(this), onSignedIn = ::ensureTracking, onSignedOut = ::stopLocation) }
    }

    private fun hasLocation() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    /** Ask for everything the background tracker needs, then start it. */
    private fun ensureTracking() {
        if (!hasLocation()) {
            val perms = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
            if (Build.VERSION.SDK_INT >= 33) perms += Manifest.permission.POST_NOTIFICATIONS
            fgPerms.launch(perms.toTypedArray())
            return
        }
        startLocation(); requestBackground(); requestBatteryExemption(); promptDeviceAdmin()
    }

    /** Background location is a separate grant on Android 10+ ("Allow all the time"). */
    private fun requestBackground() {
        if (Build.VERSION.SDK_INT >= 29 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_BACKGROUND_LOCATION) != PackageManager.PERMISSION_GRANTED
        ) bgPerm.launch(Manifest.permission.ACCESS_BACKGROUND_LOCATION)
    }

    /** Ask the OS to stop battery-optimising us, so the service is not killed in the background. */
    private fun requestBatteryExemption() {
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        if (!pm.isIgnoringBatteryOptimizations(packageName)) {
            runCatching {
                startActivity(Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName")))
            }
        }
    }

    private fun promptDeviceAdmin() {
        val dpm = getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        if (!dpm.isAdminActive(adminComponent(this))) {
            runCatching {
                adminLauncher.launch(
                    Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                        .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, adminComponent(this))
                        .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, "Protects this work app from being uninstalled."),
                )
            }
        }
    }

    private fun startLocation() =
        ContextCompat.startForegroundService(this, Intent(this, LocationService::class.java))

    private fun stopLocation() {
        stopService(Intent(this, LocationService::class.java))
    }
}
