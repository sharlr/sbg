package com.nexusrajan.sbge

import android.content.Context
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

/** The SBG deployment this app talks to. Change SERVER to point at another install, then rebuild. */
const val SERVER = "https://sbg.nexusrajan.com"
private const val API = "$SERVER/api/v1"
private val JSON = "application/json; charset=utf-8".toMediaType()

class ApiException(val code: String, override val message: String) : Exception(message)

/** Persists cookies (the session) in SharedPreferences so the employee stays logged in across restarts. */
private class CookieStore(ctx: Context) : CookieJar {
    private val prefs = ctx.getSharedPreferences("sbg_cookies", Context.MODE_PRIVATE)
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        val incoming = cookies.associateBy { it.name }
        val kept = load(url).filter { it.name !in incoming }
        val all = (kept + cookies).map { it.toString() }.toMutableSet()
        prefs.edit().putStringSet("c", all).apply()
    }
    override fun loadForRequest(url: HttpUrl): List<Cookie> = load(url).filter { it.matches(url) }
    private fun load(url: HttpUrl): List<Cookie> =
        (prefs.getStringSet("c", emptySet()) ?: emptySet()).mapNotNull { Cookie.parse(url, it) }
    fun clear() = prefs.edit().clear().apply()
}

class Api(ctx: Context) {
    private val app = ctx.applicationContext
    private val cookies = CookieStore(app)
    private val client = OkHttpClient.Builder().cookieJar(cookies).build()
    private val prefs = app.getSharedPreferences("sbg_app", Context.MODE_PRIVATE)

    var slug: String
        get() = prefs.getString("slug", "") ?: ""
        set(v) { prefs.edit().putString("slug", v).apply() }

    // Saved login ("remember me"): company + email in prefs, password encrypted via the AndroidKeyStore.
    // Kept across logout so the fields prefill next time; cleared when the user unticks "remember me".
    fun saveLogin(tenant: String, email: String, password: String) =
        prefs.edit().putString("rt", tenant).putString("re", email).putString("rp", encryptSecret(password) ?: "").apply()
    fun savedLogin(): Triple<String, String, String>? {
        val e = prefs.getString("re", "") ?: ""
        if (e.isBlank()) return null
        val pw = prefs.getString("rp", "")?.takeIf { it.isNotBlank() }?.let { decryptSecret(it) } ?: ""
        return Triple(prefs.getString("rt", "") ?: "", e, pw)
    }
    fun clearSavedLogin() = prefs.edit().remove("rt").remove("re").remove("rp").apply()

    private fun tenant() = "$API/t/$slug"

    /** Blocking request. Call from a background thread (Dispatchers.IO). Returns the parsed JSON body text. */
    private fun call(method: String, url: String, body: JSONObject?): String {
        val builder = Request.Builder().url(url).header("Origin", SERVER).header("Accept", "application/json").header("User-Agent", "NexusSBG-E okhttp")
        val rb = body?.toString()?.toRequestBody(JSON)
        when (method) {
            "GET" -> builder.get()
            "POST" -> builder.post(rb ?: "".toRequestBody(JSON))
            else -> builder.method(method, rb)
        }
        client.newCall(builder.build()).execute().use { res ->
            val text = res.body?.string().orEmpty()
            if (!res.isSuccessful) {
                val err = runCatching { JSONObject(text).getJSONObject("error") }.getOrNull()
                throw ApiException(err?.optString("code") ?: "HTTP_${res.code}", err?.optString("message") ?: "Request failed (${res.code})")
            }
            return text
        }
    }

    private fun obj(method: String, url: String, body: JSONObject? = null) = JSONObject(call(method, url, body).ifBlank { "{}" })
    private fun arr(method: String, url: String) = JSONArray(call(method, url, null).ifBlank { "[]" })

    // ---- Auth ----
    fun login(tenant: String, email: String, password: String) {
        obj("POST", "$API/auth/login", JSONObject().put("email", email).put("password", password))
        val me = obj("GET", "$API/auth/me")
        val tenants = (me.optJSONArray("tenants") ?: JSONArray()).let { a -> (0 until a.length()).map { a.getJSONObject(it) } }
        if (tenants.isEmpty()) throw ApiException("NO_TENANT", "This account is not linked to any company.")
        val wanted = tenant.trim()
        val chosen = when {
            wanted.isEmpty() && tenants.size == 1 -> tenants[0]
            else -> tenants.firstOrNull { it.optString("slug").equals(wanted, true) || it.optString("name").equals(wanted, true) }
        } ?: throw ApiException("NO_TENANT", "No company \"$wanted\" for this account. Check the company name.")
        slug = chosen.getString("slug")
    }
    fun logout() { runCatching { call("POST", "$API/auth/logout", null) }; cookies.clear(); slug = "" }
    fun isLoggedIn(): Boolean = slug.isNotEmpty() && runCatching { obj("GET", "$API/auth/me").optJSONArray("tenants")?.let { it.length() > 0 } == true }.getOrDefault(false)

    // ---- Employee data ----
    fun context() = obj("GET", "${tenant()}/context")
    fun attendance() = obj("GET", "${tenant()}/attendance/me")
    fun punch(eventType: String, lat: Double?, lng: Double?, acc: Double?) = obj(
        "POST", "${tenant()}/attendance/punch",
        JSONObject().put("eventType", eventType).putFix(lat, lng, acc).put("deviceTimestamp", nowIso()),
    )
    fun visits() = arr("GET", "${tenant()}/visits?mine=1") // only my own visits (so check-out/submit always act on mine)
    fun myLocations() = arr("GET", "${tenant()}/my/locations")
    fun workOrders() = arr("GET", "${tenant()}/my/work-orders")
    fun checkIn(locationId: String, workOrderId: String?, lat: Double?, lng: Double?, acc: Double?, explanation: String?) = obj(
        "POST", "${tenant()}/visits/check-in",
        JSONObject().put("clientLocationId", locationId).apply {
            if (!workOrderId.isNullOrBlank()) put("workOrderId", workOrderId)
            if (!explanation.isNullOrBlank()) put("explanation", explanation)
        }.putFix(lat, lng, acc).put("deviceTimestamp", nowIso()),
    )
    // Check out (work optional — becomes a DRAFT to finish later). `late` marks a missed check-out, needs an explanation.
    fun checkOut(visitId: String, workDescription: String?, lat: Double?, lng: Double?, acc: Double?, late: Boolean = false, explanation: String? = null) = obj(
        "POST", "${tenant()}/visits/$visitId/check-out",
        JSONObject().apply {
            if (!workDescription.isNullOrBlank()) put("workDescription", workDescription)
            if (late) put("late", true)
            if (!explanation.isNullOrBlank()) put("explanation", explanation)
        }.putFix(lat, lng, acc).put("deviceTimestamp", nowIso()),
    )
    fun updateVisitWork(visitId: String, workDescription: String) = obj("POST", "${tenant()}/visits/$visitId/update", JSONObject().put("workDescription", workDescription))
    fun submitVisit(visitId: String) = call("POST", "${tenant()}/visits/$visitId/submit", null)
    fun manualVisit(locationId: String, workDescription: String?, explanation: String, startIso: String, endIso: String?) = obj(
        "POST", "${tenant()}/visits/manual",
        JSONObject().put("clientLocationId", locationId).put("explanation", explanation).put("checkInAt", startIso).apply {
            if (!endIso.isNullOrBlank()) put("checkOutAt", endIso)
            if (!workDescription.isNullOrBlank()) put("workDescription", workDescription)
        },
    )
    fun tasksOpen() = arr("GET", "${tenant()}/tasks?status=open")

    // ---- Trips (going out during work hours) ----
    fun trips() = arr("GET", "${tenant()}/trips?mine=1")
    fun startTrip(purpose: String, destination: String, contactName: String?, contactPhone: String?, plan: String?, lat: Double?, lng: Double?, acc: Double?) = obj(
        "POST", "${tenant()}/trips",
        JSONObject().put("purpose", purpose).put("destination", destination).apply {
            if (!contactName.isNullOrBlank()) put("contactName", contactName)
            if (!contactPhone.isNullOrBlank()) put("contactPhone", contactPhone)
            if (!plan.isNullOrBlank()) put("plan", plan)
        }.putFix(lat, lng, acc).put("deviceTimestamp", nowIso()),
    )
    fun endTrip(id: String, outcome: String, amountSpent: String?, lat: Double?, lng: Double?, acc: Double?) = obj(
        "POST", "${tenant()}/trips/$id/end",
        JSONObject().put("outcome", outcome).apply { if (!amountSpent.isNullOrBlank()) put("amountSpent", amountSpent) }
            .putFix(lat, lng, acc).put("deviceTimestamp", nowIso()),
    )

    // ---- Client records ----
    fun inventory(query: String) = obj("GET", "${tenant()}/client-inventory?q=${enc(query)}").optJSONArray("items") ?: JSONArray()
    fun credentials(query: String) = obj("GET", "${tenant()}/client-credentials?q=${enc(query)}").optJSONArray("items") ?: JSONArray()
    fun revealCredential(id: String): String = obj("POST", "${tenant()}/client-credentials/$id/reveal").optString("password")

    fun options(resource: String) = arr("GET", "${tenant()}/r/$resource/options") // [{id,label}]
    // Inventory add/update (no delete from the app). Body keys match the client-assets resource fields.
    fun saveAsset(id: String?, fields: JSONObject) =
        if (id == null) obj("POST", "${tenant()}/r/client-assets", fields) else obj("PATCH", "${tenant()}/r/client-assets/$id", fields)
    // Credentials add/update (no delete). password omitted = keep existing.
    fun saveCredential(id: String?, fields: JSONObject) =
        if (id == null) obj("POST", "${tenant()}/client-credentials", fields) else obj("PATCH", "${tenant()}/client-credentials/$id", fields)

    fun sendPositions(points: JSONArray) {
        if (points.length() > 0) call("POST", "${tenant()}/my/positions", JSONObject().put("positions", points))
    }

    // ---- Team chat (1:1 direct messages; same endpoints as the web + CEO app) ----
    fun chatContacts() = arr("GET", "${tenant()}/chat/contacts")
    fun chatThreads() = arr("GET", "${tenant()}/chat/threads")
    fun chatOpen(userId: String) = obj("POST", "${tenant()}/chat/threads", JSONObject().put("userId", userId))
    fun chatMessages(threadId: String, after: String?) =
        obj("GET", "${tenant()}/chat/threads/$threadId/messages${if (after.isNullOrBlank()) "" else "?after=${enc(after)}"}")
    fun chatSend(threadId: String, body: String) =
        obj("POST", "${tenant()}/chat/threads/$threadId/messages", JSONObject().put("body", body))

    // Notes: public (everyone) or private (me only).
    fun notes() = arr("GET", "${tenant()}/notes")
    fun createNote(body: String, isPrivate: Boolean) =
        obj("POST", "${tenant()}/notes", JSONObject().put("body", body).put("isPrivate", isPrivate))
    fun deleteNote(id: String) = call("DELETE", "${tenant()}/notes/$id", null)
}

private fun enc(s: String): String = java.net.URLEncoder.encode(s, "UTF-8")

private fun JSONObject.putFix(lat: Double?, lng: Double?, acc: Double?): JSONObject {
    put("lat", lat ?: JSONObject.NULL); put("lng", lng ?: JSONObject.NULL); put("accuracy", acc ?: JSONObject.NULL)
    return this
}
