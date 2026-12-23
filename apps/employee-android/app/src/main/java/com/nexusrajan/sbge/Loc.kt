package com.nexusrajan.sbge

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.CancellationSignal
import android.os.Looper
import androidx.core.content.ContextCompat
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume

private fun permitted(ctx: Context): Boolean =
    ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
        ContextCompat.checkSelfPermission(ctx, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

/**
 * A position for a punch / check-in / visit. Actively asks the GPS and network providers for a
 * fresh fix (so coordinates are captured even when nothing is cached yet), waits up to ~12s, then
 * falls back to the last known fix. Returns null only when location is truly unavailable or not
 * permitted — the punch still goes through without coordinates in that case.
 */
suspend fun lastFix(ctx: Context): Triple<Double, Double, Double?>? {
    if (!permitted(ctx)) return null
    val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
    val loc = (withTimeoutOrNull(12_000L) { freshFix(ctx, lm) }) ?: lastKnown(lm) ?: return null
    return Triple(loc.latitude, loc.longitude, if (loc.hasAccuracy()) loc.accuracy.toDouble() else null)
}

/** Most recent cached fix across providers (may be null / stale). */
private fun lastKnown(lm: LocationManager): Location? = try {
    listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        .mapNotNull { runCatching { lm.getLastKnownLocation(it) }.getOrNull() }
        .maxByOrNull { it.time }
} catch (_: SecurityException) { null }

/** A single fresh fix from the first enabled provider to report one; null if none report in time. */
private suspend fun freshFix(ctx: Context, lm: LocationManager): Location? = suspendCancellableCoroutine { cont ->
    val providers = listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)
        .filter { runCatching { lm.isProviderEnabled(it) }.getOrDefault(false) }
    if (providers.isEmpty()) { cont.resume(null); return@suspendCancellableCoroutine }
    val done = AtomicBoolean(false)
    fun deliver(loc: Location?) { if (loc != null && done.compareAndSet(false, true) && cont.isActive) cont.resume(loc) }
    try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val signal = CancellationSignal()
            providers.forEach { lm.getCurrentLocation(it, signal, ctx.mainExecutor) { loc -> deliver(loc) } }
            cont.invokeOnCancellation { runCatching { signal.cancel() } }
        } else {
            val listener = LocationListener { loc -> deliver(loc) }
            providers.forEach { @Suppress("DEPRECATION") lm.requestSingleUpdate(it, listener, Looper.getMainLooper()) }
            cont.invokeOnCancellation { runCatching { lm.removeUpdates(listener) } }
        }
    } catch (_: SecurityException) { if (cont.isActive) cont.resume(null) }
}
