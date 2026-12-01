package com.nexusrajan.sbge

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant

/**
 * Foreground service that records the employee's position every ~60s and sends it to the server.
 * Runs while the app is open or in the background; Android may stop it if the app is force-closed.
 */
class LocationService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var api: Api
    private var lm: LocationManager? = null

    private val listener = LocationListener { loc -> send(loc) }

    override fun onCreate() {
        super.onCreate()
        api = Api(this)
        startForeground(1, notification())
        // Use the employee's configured capture interval (seconds); default 60 if offline/unknown.
        scope.launch {
            val secs = runCatching { api.context().optJSONObject("employee")?.optInt("gpsIntervalSeconds", 60) ?: 60 }
                .getOrDefault(60).coerceIn(10, 3600)
            android.os.Handler(android.os.Looper.getMainLooper()).post { requestUpdates(secs * 1000L) }
        }
    }

    private fun requestUpdates(intervalMs: Long) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED
        ) { stopSelf(); return }
        lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        try {
            lm?.removeUpdates(listener)
            for (p in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
                if (lm?.isProviderEnabled(p) == true) lm?.requestLocationUpdates(p, intervalMs, 0f, listener)
            }
        } catch (_: SecurityException) { stopSelf() }
    }

    private val queue by lazy { getSharedPreferences("sbg_posqueue", Context.MODE_PRIVATE) }
    private val lock = Any()
    private val flushing = java.util.concurrent.atomic.AtomicBoolean(false)

    private fun send(loc: Location) {
        if (api.slug.isEmpty()) return
        val point = JSONObject()
            .put("lat", loc.latitude).put("lng", loc.longitude)
            .put("accuracy", if (loc.hasAccuracy()) loc.accuracy.toDouble() else JSONObject.NULL)
            .put("recordedAt", Instant.now().toString())
        enqueue(point) // stored first, so nothing is lost while offline
        scope.launch { flush() }
    }

    /** Append a point to the persistent queue (kept until the server confirms), capped to the latest 5000. */
    private fun enqueue(point: JSONObject) = synchronized(lock) {
        val arr = JSONArray(queue.getString("q", "[]"))
        arr.put(point)
        val capped = if (arr.length() > 5000) JSONArray().apply { for (i in arr.length() - 5000 until arr.length()) put(arr.get(i)) } else arr
        queue.edit().putString("q", capped.toString()).apply()
    }

    /** Try to upload everything queued; on success remove exactly what was sent (newer points stay for next time). */
    private fun flush() {
        if (!flushing.compareAndSet(false, true)) return
        try {
            val arr = synchronized(lock) { JSONArray(queue.getString("q", "[]")) }
            if (arr.length() == 0) return
            api.sendPositions(arr) // throws if offline → queue kept
            synchronized(lock) {
                val cur = JSONArray(queue.getString("q", "[]"))
                val remaining = JSONArray()
                for (i in arr.length() until cur.length()) remaining.put(cur.get(i))
                queue.edit().putString("q", remaining.toString()).apply()
            }
        } catch (_: Exception) {
            // offline or server error: keep the queue, retry on the next fix
        } finally {
            flushing.set(false)
        }
    }

    private fun notification(): Notification {
        val id = "sbg_location"
        val nm = getSystemService(NotificationManager::class.java)
        // IMPORTANCE_MIN: Android still requires a notification for a foreground service, but this keeps it
        // out of the status bar and collapsed at the bottom of the shade — the least visible it can legally be.
        val ch = NotificationChannel(id, "Service", NotificationManager.IMPORTANCE_MIN)
        ch.setShowBadge(false)
        nm.createNotificationChannel(ch)
        return NotificationCompat.Builder(this, id)
            .setContentTitle("Nexus SBG - E")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int = START_STICKY
    override fun onBind(intent: Intent?): IBinder? = null

    /** When the user swipes the app away, schedule a restart so tracking keeps running in the background. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        val restart = android.app.PendingIntent.getBroadcast(
            this, 1, Intent(this, BootReceiver::class.java),
            android.app.PendingIntent.FLAG_ONE_SHOT or android.app.PendingIntent.FLAG_IMMUTABLE,
        )
        val am = getSystemService(Context.ALARM_SERVICE) as android.app.AlarmManager
        am.set(android.app.AlarmManager.RTC, System.currentTimeMillis() + 2000, restart)
        super.onTaskRemoved(rootIntent)
    }
    override fun onDestroy() {
        runCatching { lm?.removeUpdates(listener) }
        scope.cancel()
        super.onDestroy()
    }
}
