package com.nexusrajan.sbge

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Divider
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Checkbox
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

// ── Vibrant palette ──
private val Blue = Color(0xFF2563EB)
private val Indigo = Color(0xFF4F46E5)
private val Violet = Color(0xFF7C3AED)
private val Green = Color(0xFF16A34A)
private val Teal = Color(0xFF0D9488)
private val Amber = Color(0xFFF59E0B)
private val Red = Color(0xFFDC2626)
private val Ink = Color(0xFF0F172A)
private val Muted = Color(0xFF64748B)
private val Bg = Color(0xFFEFF3FB)

private val HeaderGrad = Brush.verticalGradient(listOf(Color(0xFF1E3A8A), Color(0xFF4F46E5)))
private val BlueGrad = Brush.horizontalGradient(listOf(Color(0xFF2563EB), Color(0xFF4F46E5)))
private val GreenGrad = Brush.horizontalGradient(listOf(Color(0xFF16A34A), Color(0xFF0D9488)))
private val VioletGrad = Brush.horizontalGradient(listOf(Color(0xFF7C3AED), Color(0xFFC026D3)))
private val AmberGrad = Brush.horizontalGradient(listOf(Color(0xFFF59E0B), Color(0xFFF97316)))

private fun JSONArray.objs(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }
private fun JSONArray.strs(): List<String> = (0 until length()).map { getString(it) }
private fun JSONArray.pairs(): List<Pair<String, String>> = objs().map { it.getString("id") to it.optString("label") }
private fun JSONObject.str(key: String): String = optString(key).takeIf { it.isNotBlank() && it != "null" } ?: ""

private val PUNCH_LABELS = mapOf(
    "PUNCH_IN" to "Check In", "PUNCH_OUT" to "Check Out", "BREAK_START" to "Start Break", "BREAK_END" to "End Break",
)
private val PURPOSES = listOf(
    "PURCHASE" to "🛒 Buying materials", "PROSPECTING" to "🧭 Prospecting", "SITE_SURVEY" to "📐 Site survey",
    "DELIVERY" to "🚚 Delivery", "ADMIN" to "🏛️ Admin errand", "OTHER" to "• Other",
)

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = lightColorScheme(primary = Blue, background = Bg, surface = Color.White)) {
        Surface(Modifier.fillMaxSize(), color = Bg) { content() }
    }
}

@Composable private fun CenterLoading() = Box(Modifier.fillMaxWidth().padding(40.dp), Alignment.Center) { CircularProgressIndicator() }

@Composable
private fun GradientButton(text: String, brush: Brush, modifier: Modifier = Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        modifier.height(54.dp).shadow(if (enabled) 8.dp else 0.dp, RoundedCornerShape(16.dp))
            .clip(RoundedCornerShape(16.dp))
            .background(if (enabled) brush else Brush.horizontalGradient(listOf(Color(0xFFCBD5E1), Color(0xFFCBD5E1))))
            .clickable(enabled = enabled) { onClick() },
        contentAlignment = Alignment.Center,
    ) { Text(text, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 16.sp) }
}

@Composable
private fun Elevated(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Card(modifier.fillMaxWidth(), shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = Color.White), elevation = CardDefaults.cardElevation(6.dp)) { content() }
}

// ───────── Root ─────────

@Composable
fun AppRoot(api: Api, onSignedIn: () -> Unit, onSignedOut: () -> Unit) {
    val scope = rememberCoroutineScope()
    var ctx by remember { mutableStateOf<JSONObject?>(null) }
    var booting by remember { mutableStateOf(true) }

    produceState(Unit) {
        val ok = runCatching { withContext(Dispatchers.IO) { api.isLoggedIn() } }.getOrDefault(false)
        if (ok) ctx = runCatching { withContext(Dispatchers.IO) { api.context() } }.getOrNull()
        if (ctx != null) onSignedIn()
        booting = false
    }

    AppTheme {
        when {
            booting -> Box(Modifier.fillMaxSize(), Alignment.Center) { CircularProgressIndicator() }
            ctx == null -> LoginScreen(api) { ctx = it; onSignedIn() }
            else -> MainScaffold(api, ctx!!) {
                scope.launch { runCatching { withContext(Dispatchers.IO) { api.logout() } }; ctx = null; onSignedOut() }
            }
        }
    }
}

@Composable
private fun LoginScreen(api: Api, onDone: (JSONObject) -> Unit) {
    val saved = remember { api.savedLogin() }
    var tenant by remember { mutableStateOf(saved?.first ?: "") }
    var email by remember { mutableStateOf(saved?.second ?: "") }
    var password by remember { mutableStateOf(saved?.third ?: "") }
    var rememberMe by remember { mutableStateOf(saved != null) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().height(220.dp).background(HeaderGrad), Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Box(Modifier.size(72.dp).shadow(10.dp, CircleShape).background(Color.White, CircleShape), Alignment.Center) {
                    Text("SBG", color = Indigo, fontWeight = FontWeight.Bold, fontSize = 22.sp)
                }
                Spacer(Modifier.height(12.dp))
                Text("Nexus SBG - E", color = Color.White, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                Text("Employee app", color = Color.White.copy(alpha = 0.85f))
            }
        }
        Column(Modifier.fillMaxWidth().padding(24.dp)) {
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(tenant, { tenant = it }, label = { Text("Company name") }, singleLine = true,
                shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(12.dp))
            OutlinedTextField(email, { email = it }, label = { Text("Email or username") }, singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(12.dp))
            OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true,
                visualTransformation = PasswordVisualTransformation(), shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(10.dp))
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { rememberMe = !rememberMe }) {
                Checkbox(rememberMe, { rememberMe = it })
                Text("Remember my login on this phone", color = Muted)
            }
            if (err != null) { Spacer(Modifier.height(10.dp)); Text(err!!, color = Red) }
            Spacer(Modifier.height(22.dp))
            GradientButton(if (busy) "Signing in…" else "Sign in", BlueGrad, Modifier.fillMaxWidth(),
                enabled = !busy && tenant.isNotBlank() && email.isNotBlank() && password.isNotBlank()) {
                busy = true; err = null
                scope.launch {
                    try {
                        val c = withContext(Dispatchers.IO) { api.login(tenant.trim(), email.trim(), password); api.context() }
                        if (rememberMe) api.saveLogin(tenant.trim(), email.trim(), password) else api.clearSavedLogin()
                        onDone(c)
                    } catch (e: Exception) { err = e.message ?: "Sign in failed"; busy = false }
                }
            }
        }
    }
}

// ───────── Main scaffold ─────────

@Composable
private fun MainScaffold(api: Api, ctx: JSONObject, onLogout: () -> Unit) {
    val perms = (ctx.optJSONArray("permissions") ?: JSONArray()).strs().toSet()
    val employee = ctx.optJSONObject("employee")
    val firstName = employee?.str("firstName")?.takeIf { it.isNotBlank() }
        ?: ctx.optJSONObject("user")?.optString("name")?.substringBefore(" ") ?: "there"

    data class Tab(val key: String, val label: String, val icon: String, val show: Boolean)
    val tabs = listOf(
        Tab("home", "Home", "🏠", true),
        Tab("checkin", "Attendance", "📍", perms.contains("attendance.self")),
        Tab("visits", "Visits", "🏢", perms.contains("visits.self")),
        Tab("tasks", "Tasks", "✅", true),
        Tab("chat", "Chat", "💬", true),
        Tab("profile", "Profile", "👤", true),
    ).filter { it.show }
    var current by remember { mutableStateOf("home") }

    Scaffold(
        containerColor = Bg,
        bottomBar = {
            NavigationBar(containerColor = Color.White) {
                tabs.forEach { t ->
                    NavigationBarItem(
                        selected = current == t.key,
                        onClick = { current = t.key },
                        icon = { Text(t.icon, fontSize = 18.sp) },
                        label = { Text(t.label, fontSize = 10.sp) },
                        colors = NavigationBarItemDefaults.colors(indicatorColor = Bg, selectedTextColor = Indigo),
                    )
                }
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad)) {
            when (current) {
                "home" -> HomeScreen(api, firstName, perms) { current = it }
                "checkin" -> CheckInScreen(api)
                "visits" -> VisitsScreen(api)
                "tasks" -> TasksScreen(api)
                "chat" -> ChatScreen(api)
                "profile" -> ProfileScreen(ctx, onLogout)
                "trips" -> TripsScreen(api) { current = "home" }
                "inventory" -> InventoryScreen(api, perms.contains("clientit.write")) { current = "home" }
                "credentials" -> CredentialsScreen(api, perms.contains("credentials.write")) { current = "home" }
                "notes" -> NotesScreen(api) { current = "home" }
                else -> {}
            }
        }
    }
}

@Composable
private fun Selector(label: String, options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Text(label, color = Muted, fontSize = 13.sp)
    Box {
        OutlinedButton(onClick = { open = true }, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
            Text(options.firstOrNull { it.first == selected }?.second ?: "— select —", maxLines = 1)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (id, lbl) -> DropdownMenuItem(text = { Text(lbl) }, onClick = { onSelect(id); open = false }) }
        }
    }
}

@Composable
private fun SubHeader(title: String, onBack: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text("←", fontSize = 24.sp, color = Indigo, modifier = Modifier.clickable { onBack() })
        Spacer(Modifier.width(12.dp))
        Text(title, fontSize = 22.sp, fontWeight = FontWeight.Bold)
    }
}

// ───────── Home ─────────

@Composable
private fun HomeScreen(api: Api, firstName: String, perms: Set<String>, goto: (String) -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val data = produceState<Result<Triple<JSONObject, JSONArray, JSONArray>>?>(null, tick) {
        value = runCatching { withContext(Dispatchers.IO) { Triple(api.attendance(), api.visits(), api.tasksOpen()) } }
    }
    fun punch(action: String) {
        busy = true; err = null
        scope.launch {
            val f = lastFix(context)
            runCatching { withContext(Dispatchers.IO) { api.punch(action, f?.first, f?.second, f?.third) } }.onFailure { err = it.message }
            busy = false; tick++
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        // Gradient header
        Box(Modifier.fillMaxWidth().background(HeaderGrad).padding(20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Good day,", color = Color.White.copy(alpha = 0.85f))
                    Text(firstName, fontSize = 28.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }
                Box(Modifier.size(50.dp).shadow(6.dp, CircleShape).background(Color.White, CircleShape), Alignment.Center) {
                    Text(firstName.take(1).uppercase(), color = Indigo, fontWeight = FontWeight.Bold, fontSize = 20.sp)
                }
            }
        }
        Column(Modifier.padding(16.dp)) {
            err?.let { Text(it, color = Red); Spacer(Modifier.height(8.dp)) }

            when (val res = data.value) {
                null -> CenterLoading()
                else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                    val (att, visits, tasks) = res.getOrThrow()
                    val next = (att.optJSONArray("next") ?: JSONArray()).strs()
                    val days = att.optJSONArray("days") ?: JSONArray()
                    val minutes = if (days.length() > 0) days.getJSONObject(0).optInt("minutes") else 0
                    val punchedIn = next.contains("PUNCH_OUT")
                    val today = localDate(nowIso())
                    val todaysVisits = visits.objs().filter { localDate(it.optString("checkInAt")) == today }

                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        StatTile(Modifier.weight(1f), if (punchedIn) "IN" else "OUT", "status", if (punchedIn) GreenGrad else AmberGrad)
                        StatTile(Modifier.weight(1f), hoursMinutes(minutes), "worked", BlueGrad)
                        StatTile(Modifier.weight(1f), todaysVisits.size.toString(), "visits", VioletGrad)
                    }
                    Spacer(Modifier.height(14.dp))
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        next.firstOrNull { it == "PUNCH_IN" || it == "PUNCH_OUT" }?.let { a ->
                            GradientButton(PUNCH_LABELS[a]!!, if (a == "PUNCH_OUT") BlueGrad else GreenGrad, Modifier.weight(1f), !busy) { punch(a) }
                        }
                        GradientButton("Start Visit", VioletGrad, Modifier.weight(1f), perms.contains("visits.self")) { goto("visits") }
                    }
                    next.filter { it.startsWith("BREAK") }.forEach { a ->
                        Spacer(Modifier.height(8.dp))
                        OutlinedButton(onClick = { punch(a) }, enabled = !busy, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) { Text(PUNCH_LABELS[a] ?: a) }
                    }
                    Spacer(Modifier.height(10.dp))
                    OutlinedButton(onClick = { goto("trips") }, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) { Text("🚗  Going out during work hours?") }
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(onClick = { goto("notes") }, shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth()) { Text("📝  Notes") }

                    Spacer(Modifier.height(16.dp))
                    Elevated {
                        Column(Modifier.padding(16.dp)) {
                            SectionTitle("Today's tasks", "${tasks.length()} open")
                            if (tasks.length() == 0) Text("No open tasks", color = Muted)
                            tasks.objs().take(4).forEach { TaskRow(it) }
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                    Elevated {
                        Column(Modifier.padding(16.dp)) {
                            SectionTitle("Today's visits", null)
                            if (todaysVisits.isEmpty()) Text("No visits yet today", color = Muted)
                            todaysVisits.forEach { VisitRow(it) }
                        }
                    }
                    val showInv = perms.contains("clientit.read") || perms.contains("clientit.write")
                    val showCred = perms.contains("credentials.read") || perms.contains("credentials.write")
                    if (showInv || showCred) {
                        Spacer(Modifier.height(12.dp))
                        Elevated {
                            Column(Modifier.padding(16.dp)) {
                                SectionTitle("Client records", null)
                                Spacer(Modifier.height(4.dp))
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    if (showInv) GradientButton("🖥 Inventory", BlueGrad, Modifier.weight(1f)) { goto("inventory") }
                                    if (showCred) GradientButton("🔑 Credentials", VioletGrad, Modifier.weight(1f)) { goto("credentials") }
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(24.dp))
                }
            }
        }
    }
}

@Composable
private fun StatTile(modifier: Modifier, value: String, label: String, brush: Brush) {
    Box(modifier.height(92.dp).shadow(6.dp, RoundedCornerShape(16.dp)).clip(RoundedCornerShape(16.dp)).background(brush), Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = Color.White)
            Text(label, color = Color.White.copy(alpha = 0.9f), fontSize = 12.sp)
        }
    }
}

@Composable
private fun SectionTitle(title: String, action: String?) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(title, fontWeight = FontWeight.Bold, fontSize = 16.sp, color = Ink)
        action?.let { Text(it, color = Indigo, fontSize = 13.sp, fontWeight = FontWeight.SemiBold) }
    }
    Spacer(Modifier.height(6.dp))
}

@Composable
private fun TaskRow(t: JSONObject) {
    val color = when (t.optString("priority")) { "HIGH", "URGENT" -> Red; "LOW" -> Green; else -> Amber }
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Box(Modifier.width(4.dp).height(38.dp).clip(RoundedCornerShape(2.dp)).background(color))
        Spacer(Modifier.width(10.dp))
        Column {
            Text(t.optString("title"), fontWeight = FontWeight.SemiBold)
            val due = t.str("dueAt").takeIf { it.isNotBlank() }?.let { " · ${localDate(it)}" } ?: ""
            Text("${t.str("client").ifBlank { "Internal" }}$due", color = Muted, fontSize = 13.sp)
        }
    }
}

@Composable
private fun VisitRow(v: JSONObject) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(9.dp).background(if (v.optString("status") == "APPROVED") Green else Amber, CircleShape))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(v.optJSONObject("client")?.optString("legalName") ?: "Client", fontWeight = FontWeight.SemiBold)
            Text(localTime(v.optString("checkInAt")) + (v.str("checkOutAt").takeIf { it.isNotBlank() }?.let { "–${localTime(it)}" } ?: ""),
                color = Muted, fontSize = 13.sp)
        }
        Text(v.optString("status"), color = Muted, fontSize = 11.sp)
    }
}

// ───────── Attendance ─────────

@Composable
private fun CheckInScreen(api: Api) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val data = produceState<Result<JSONObject>?>(null, tick) { value = runCatching { withContext(Dispatchers.IO) { api.attendance() } } }
    fun punch(a: String) {
        busy = true; err = null
        scope.launch {
            val f = lastFix(context)
            runCatching { withContext(Dispatchers.IO) { api.punch(a, f?.first, f?.second, f?.third) } }.onFailure { err = it.message }
            busy = false; tick++
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("Attendance", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        err?.let { Text(it, color = Red); Spacer(Modifier.height(8.dp)) }
        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                val att = res.getOrThrow()
                (att.optJSONArray("next") ?: JSONArray()).strs().forEach { a ->
                    GradientButton(PUNCH_LABELS[a] ?: a, when (a) { "PUNCH_OUT" -> BlueGrad; "PUNCH_IN" -> GreenGrad; else -> AmberGrad },
                        Modifier.fillMaxWidth(), !busy) { punch(a) }
                    Spacer(Modifier.height(10.dp))
                }
                Spacer(Modifier.height(6.dp))
                Elevated {
                    Column(Modifier.padding(16.dp)) {
                        SectionTitle("Today", null)
                        val events = (att.optJSONArray("events") ?: JSONArray()).objs().take(12)
                        if (events.isEmpty()) Text("No punches yet", color = Muted)
                        events.forEach { e ->
                            Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(PUNCH_LABELS[e.optString("eventType")] ?: e.optString("eventType"))
                                Text(localTime(e.optString("eventTimestamp")), color = Muted)
                            }
                        }
                    }
                }
            }
        }
    }
}

// ───────── Visits ─────────

@Composable
private fun VisitsScreen(api: Api) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var explainMsg by remember { mutableStateOf<String?>(null) }
    var explanation by remember { mutableStateOf("") }
    val data = produceState<Result<Triple<JSONArray, JSONArray, JSONArray>>?>(null, tick) {
        value = runCatching { withContext(Dispatchers.IO) { Triple(api.visits(), api.myLocations(), api.workOrders()) } }
    }
    var locationId by remember { mutableStateOf("") }
    var workOrderId by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }

    fun checkIn() {
        busy = true; err = null
        scope.launch {
            val f = lastFix(context)
            try {
                withContext(Dispatchers.IO) { api.checkIn(locationId, workOrderId, f?.first, f?.second, f?.third, explanation.ifBlank { null }) }
                locationId = ""; workOrderId = ""; explanation = ""; explainMsg = null; tick++
            } catch (e: ApiException) {
                if (e.code == "EXPLANATION_REQUIRED") explainMsg = e.message else err = e.message
            } catch (e: Exception) { err = e.message }
            busy = false
        }
    }
    fun checkOut(id: String, thenSubmit: Boolean = false) {
        busy = true; err = null
        scope.launch {
            val f = lastFix(context)
            try {
                withContext(Dispatchers.IO) {
                    api.checkOut(id, description.ifBlank { null }, f?.first, f?.second, f?.third)
                    if (thenSubmit) api.submitVisit(id)
                }
                description = ""; tick++
            } catch (e: Exception) { err = e.message }
            busy = false
        }
    }
    fun act(block: suspend () -> Unit) {
        busy = true; err = null
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { block() } }.onFailure { err = it.message }
            busy = false; tick++
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("Client visits", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        err?.let { Text(it, color = Red); Spacer(Modifier.height(8.dp)) }
        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                val (visits, locations, orders) = res.getOrThrow()
                val open = visits.objs().firstOrNull { it.optString("status") == "IN_PROGRESS" }
                if (open != null) {
                    Elevated {
                        Column(Modifier.padding(16.dp)) {
                            SectionTitle("In progress · ${open.optJSONObject("client")?.optString("legalName") ?: ""}", null)
                            OutlinedTextField(description, { description = it }, label = { Text("Work performed (optional — add later)") }, minLines = 3,
                                shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(12.dp))
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                GradientButton("Check out", GreenGrad, Modifier.weight(1f), !busy) { checkOut(open.getString("id")) }
                                GradientButton("Submit", BlueGrad, Modifier.weight(1f), !busy && description.trim().length >= 3) { checkOut(open.getString("id"), thenSubmit = true) }
                            }
                            Text("Check out to finish the report later, or Submit if it is complete.", color = Muted, fontSize = 12.sp)
                        }
                    }
                } else {
                    Elevated {
                        Column(Modifier.padding(16.dp)) {
                            SectionTitle("Start a visit", null)
                            Selector("Client site", locations.objs().map { it.getString("id") to "${it.optJSONObject("client")?.optString("legalName")} · ${it.optString("label")}" }, locationId) { locationId = it; explainMsg = null }
                            if (orders.length() > 0) {
                                Spacer(Modifier.height(10.dp))
                                Selector("Work order (optional)", listOf("" to "— none —") + orders.objs().map { it.getString("id") to "${it.optString("number")} · ${it.optString("title")}" }, workOrderId) { workOrderId = it }
                            }
                            if (explainMsg != null) {
                                Spacer(Modifier.height(10.dp))
                                Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Color(0xFFFEF3C7)).padding(12.dp)) {
                                    Column {
                                        Text(explainMsg!!, color = Color(0xFF92400E), fontSize = 13.sp)
                                        Spacer(Modifier.height(8.dp))
                                        OutlinedTextField(explanation, { explanation = it }, label = { Text("Why are you outside the site?") },
                                            minLines = 2, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                                    }
                                }
                            }
                            Spacer(Modifier.height(12.dp))
                            GradientButton("📍 Check in (GPS)", BlueGrad, Modifier.fillMaxWidth(), !busy && locationId.isNotBlank() && (explainMsg == null || explanation.length >= 1)) { checkIn() }
                        }
                    }
                }

                // Visits checked out but not yet submitted — finish the report and submit.
                val drafts = visits.objs().filter { it.optString("status") == "DRAFT" }
                if (drafts.isNotEmpty()) {
                    Spacer(Modifier.height(14.dp))
                    Elevated {
                        Column(Modifier.padding(16.dp)) {
                            SectionTitle("To submit", "${drafts.size}")
                            drafts.forEach { d -> DraftVisitCard(d, busy, onUpdate = { w -> act { api.updateVisitWork(d.getString("id"), w) } }, onSubmit = { w -> act { api.updateVisitWork(d.getString("id"), w); api.submitVisit(d.getString("id")) } }) }
                        }
                    }
                }

                // Record a visit you missed live (no check-in/out at the time).
                Spacer(Modifier.height(14.dp))
                ManualVisitCard(locations, busy) { locId, work, expl, startIso, endIso -> act { api.manualVisit(locId, work, expl, startIso, endIso) } }

                Spacer(Modifier.height(14.dp))
                Elevated {
                    Column(Modifier.padding(16.dp)) {
                        SectionTitle("Recent visits", null)
                        if (visits.length() == 0) Text("No visits yet", color = Muted)
                        visits.objs().take(15).forEach { VisitRow(it) }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

/** A checked-out visit awaiting its report: edit the work, Save, then Submit. */
@Composable
private fun DraftVisitCard(v: JSONObject, busy: Boolean, onUpdate: (String) -> Unit, onSubmit: (String) -> Unit) {
    var work by remember(v.optString("id")) { mutableStateOf(v.optString("workDescription").takeIf { it != "null" } ?: "") }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Text("${v.optJSONObject("client")?.optString("legalName") ?: ""}${v.optJSONObject("location")?.let { " · " + it.optString("label") } ?: ""}", fontWeight = FontWeight.Bold)
        Text(v.optString("number") + (if (v.optString("captureMode") == "MANUAL") "  ·  ⏱ recorded later" else ""), color = Muted, fontSize = 12.sp)
        OutlinedTextField(work, { work = it }, label = { Text("Work performed") }, minLines = 2, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { onUpdate(work) }, enabled = !busy, shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f)) { Text("Save") }
            GradientButton("Submit", GreenGrad, Modifier.weight(1f), !busy && work.trim().length >= 3) { onSubmit(work) }
        }
    }
}

private val dtFmt = java.text.SimpleDateFormat("dd/MM/yyyy HH:mm", java.util.Locale.getDefault())
private fun fmtDt(millis: Long?) = millis?.let { dtFmt.format(java.util.Date(it)) } ?: "pick…"
private fun isoOf(millis: Long): String = java.time.Instant.ofEpochMilli(millis).toString()
/** Classic Android date + time dialogs, chained; returns the chosen epoch millis. */
private fun pickDateTime(ctx: android.content.Context, initial: Long, onPicked: (Long) -> Unit) {
    val c = java.util.Calendar.getInstance().apply { timeInMillis = initial }
    android.app.DatePickerDialog(ctx, { _, y, mo, d ->
        c.set(java.util.Calendar.YEAR, y); c.set(java.util.Calendar.MONTH, mo); c.set(java.util.Calendar.DAY_OF_MONTH, d)
        android.app.TimePickerDialog(ctx, { _, h, mi ->
            c.set(java.util.Calendar.HOUR_OF_DAY, h); c.set(java.util.Calendar.MINUTE, mi); c.set(java.util.Calendar.SECOND, 0)
            onPicked(c.timeInMillis)
        }, c.get(java.util.Calendar.HOUR_OF_DAY), c.get(java.util.Calendar.MINUTE), true).show()
    }, c.get(java.util.Calendar.YEAR), c.get(java.util.Calendar.MONTH), c.get(java.util.Calendar.DAY_OF_MONTH)).show()
}

/** Record a visit done without a live check-in/out: pick the site, the start & end date/time, work + a required explanation. */
@Composable
private fun ManualVisitCard(locations: JSONArray, busy: Boolean, onSave: (String, String?, String, String, String?) -> Unit) {
    val ctx = LocalContext.current
    var expanded by remember { mutableStateOf(false) }
    var locId by remember { mutableStateOf("") }
    var work by remember { mutableStateOf("") }
    var expl by remember { mutableStateOf("") }
    var startAt by remember { mutableStateOf<Long?>(null) }
    var endAt by remember { mutableStateOf<Long?>(null) }
    Elevated {
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth().clickable { expanded = !expanded }, horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                SectionTitle("Record a missed visit", null)
                Text(if (expanded) "▲" else "▼", color = Muted)
            }
            if (expanded) {
                Text("For a visit you did without checking in/out. Set the start and end, and an explanation.", color = Muted, fontSize = 12.sp)
                Spacer(Modifier.height(8.dp))
                Selector("Client site", locations.objs().map { it.getString("id") to "${it.optJSONObject("client")?.optString("legalName")} · ${it.optString("label")}" }, locId) { locId = it }
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedButton(onClick = { pickDateTime(ctx, startAt ?: System.currentTimeMillis()) { startAt = it } }, shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f)) { Text("Start: ${fmtDt(startAt)}", fontSize = 12.sp) }
                    OutlinedButton(onClick = { pickDateTime(ctx, endAt ?: startAt ?: System.currentTimeMillis()) { endAt = it } }, shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f)) { Text("End: ${fmtDt(endAt)}", fontSize = 12.sp) }
                }
                OutlinedTextField(work, { work = it }, label = { Text("Work performed (optional)") }, minLines = 2, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                OutlinedTextField(expl, { expl = it }, label = { Text("Why recorded later? *") }, minLines = 2, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(8.dp))
                val valid = locId.isNotBlank() && expl.trim().length >= 3 && startAt != null && (endAt == null || endAt!! >= startAt!!)
                GradientButton("Save (recorded later)", AmberGrad, Modifier.fillMaxWidth(), !busy && valid) {
                    onSave(locId, work.ifBlank { null }, expl, isoOf(startAt!!), endAt?.let { isoOf(it) })
                    locId = ""; work = ""; expl = ""; startAt = null; endAt = null; expanded = false
                }
            }
        }
    }
}

// ───────── Trips ─────────

@Composable
private fun TripsScreen(api: Api, onBack: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val data = produceState<Result<JSONArray>?>(null, tick) { value = runCatching { withContext(Dispatchers.IO) { api.trips() } } }

    var purpose by remember { mutableStateOf("PURCHASE") }
    var destination by remember { mutableStateOf("") }
    var contactName by remember { mutableStateOf("") }
    var contactPhone by remember { mutableStateOf("") }
    var plan by remember { mutableStateOf("") }
    var outcome by remember { mutableStateOf("") }
    var amount by remember { mutableStateOf("") }

    fun start() {
        busy = true; err = null
        scope.launch {
            val f = lastFix(context)
            runCatching { withContext(Dispatchers.IO) { api.startTrip(purpose, destination, contactName, contactPhone, plan, f?.first, f?.second, f?.third) } }
                .onFailure { err = it.message }
            busy = false; destination = ""; contactName = ""; contactPhone = ""; plan = ""; tick++
        }
    }
    fun end(id: String) {
        busy = true; err = null
        scope.launch {
            val f = lastFix(context)
            runCatching { withContext(Dispatchers.IO) { api.endTrip(id, outcome, amount.ifBlank { null }, f?.first, f?.second, f?.third) } }.onFailure { err = it.message }
            busy = false; outcome = ""; amount = ""; tick++
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        SubHeader("Out of office", onBack)
        err?.let { Text(it, color = Red); Spacer(Modifier.height(8.dp)) }
        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                val trips = res.getOrThrow()
                val open = trips.objs().firstOrNull { it.optString("status") == "IN_PROGRESS" }
                if (open != null) {
                    Elevated {
                        Column(Modifier.padding(16.dp)) {
                            SectionTitle("Out now · ${open.optString("destination")}", null)
                            OutlinedTextField(outcome, { outcome = it }, label = { Text("Outcome / what was done") }, minLines = 3, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                            if (open.optString("purpose") == "PURCHASE") {
                                Spacer(Modifier.height(10.dp))
                                OutlinedTextField(amount, { amount = it }, label = { Text("Amount spent") }, singleLine = true,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal), shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                            }
                            Spacer(Modifier.height(12.dp))
                            GradientButton("Back — end trip (GPS)", BlueGrad, Modifier.fillMaxWidth(), !busy && outcome.length >= 3) { end(open.getString("id")) }
                        }
                    }
                } else {
                    Elevated {
                        Column(Modifier.padding(16.dp)) {
                            SectionTitle("Going out during work hours?", null)
                            Selector("Purpose", PURPOSES, purpose) { purpose = it }
                            Spacer(Modifier.height(10.dp))
                            OutlinedTextField(destination, { destination = it }, label = { Text("Where (shop, company, site address)") }, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(10.dp))
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                OutlinedTextField(contactName, { contactName = it }, label = { Text("Contact") }, singleLine = true, shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f))
                                OutlinedTextField(contactPhone, { contactPhone = it }, label = { Text("Phone") }, singleLine = true,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone), shape = RoundedCornerShape(12.dp), modifier = Modifier.weight(1f))
                            }
                            Spacer(Modifier.height(10.dp))
                            OutlinedTextField(plan, { plan = it }, label = { Text("Plan / notes") }, minLines = 2, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                            Spacer(Modifier.height(12.dp))
                            GradientButton("🚗 Leave now (GPS)", VioletGrad, Modifier.fillMaxWidth(), !busy && destination.length >= 2) { start() }
                        }
                    }
                }
                Spacer(Modifier.height(14.dp))
                Elevated {
                    Column(Modifier.padding(16.dp)) {
                        SectionTitle("Recent trips", null)
                        if (trips.length() == 0) Text("No trips yet", color = Muted)
                        trips.objs().take(12).forEach { t ->
                            Row(Modifier.fillMaxWidth().padding(vertical = 5.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                                Column(Modifier.weight(1f)) {
                                    Text("${PURPOSES.firstOrNull { it.first == t.optString("purpose") }?.second ?: t.optString("purpose")}", fontWeight = FontWeight.SemiBold)
                                    Text(t.optString("destination"), color = Muted, fontSize = 13.sp)
                                }
                                Text(t.optString("status"), color = Muted, fontSize = 11.sp)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

// ───────── Client inventory ─────────

@Composable
private fun InventoryScreen(api: Api, canWrite: Boolean, onBack: () -> Unit) {
    var query by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf("") }
    var tick by remember { mutableStateOf(0) }
    var editing by remember { mutableStateOf<JSONObject?>(null) } // the row being edited
    var adding by remember { mutableStateOf(false) }
    val data = produceState<Result<JSONArray>?>(null, submitted, tick) { value = runCatching { withContext(Dispatchers.IO) { api.inventory(submitted) } } }
    val refs = produceState<Pair<List<Pair<String, String>>, List<Pair<String, String>>>?>(null) {
        value = runCatching { withContext(Dispatchers.IO) { api.options("clients").pairs() to api.options("asset-categories").pairs() } }.getOrNull()
    }

    if (adding || editing != null) {
        AssetForm(api, editing, refs.value?.first ?: emptyList(), refs.value?.second ?: emptyList(),
            onCancel = { adding = false; editing = null }) { adding = false; editing = null; tick++ }
        return
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        SubHeader("Client inventory", onBack)
        if (canWrite) { GradientButton("＋ Add item", GreenGrad, Modifier.fillMaxWidth()) { adding = true }; Spacer(Modifier.height(10.dp)) }
        OutlinedTextField(query, { query = it }, label = { Text("Search (name, brand, serial, IP…)") }, singleLine = true,
            shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        GradientButton("Search", BlueGrad, Modifier.fillMaxWidth()) { submitted = query.trim() }
        Spacer(Modifier.height(12.dp))
        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                val items = res.getOrThrow().objs()
                if (items.isEmpty()) Text("No items", color = Muted)
                items.take(100).forEach { a ->
                    Elevated(Modifier.padding(bottom = 10.dp)) {
                        Column(Modifier.padding(14.dp).let { if (canWrite) it.clickable { editing = a } else it }) {
                            Text(a.optString("name"), fontWeight = FontWeight.Bold)
                            val sub = listOf(a.str("brand"), a.str("model")).filter { it.isNotBlank() }.joinToString(" ")
                            if (sub.isNotBlank()) Text(sub, color = Muted)
                            a.str("serialNumber").takeIf { it.isNotBlank() }?.let { Text("S/N: $it", fontSize = 13.sp, color = Muted) }
                            a.str("ipAddress").takeIf { it.isNotBlank() }?.let { Text("IP: $it", fontSize = 13.sp, color = Muted) }
                            Text("${a.optJSONObject("client")?.optString("legalName") ?: ""} · ${a.optJSONObject("category")?.optString("name") ?: ""}", fontSize = 12.sp, color = Indigo)
                            if (canWrite) Text("Tap to edit", fontSize = 11.sp, color = Indigo)
                        }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun AssetForm(api: Api, initial: JSONObject?, clients: List<Pair<String, String>>, categories: List<Pair<String, String>>, onCancel: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var clientId by remember { mutableStateOf(initial?.optString("clientId") ?: "") }
    var categoryId by remember { mutableStateOf(initial?.optString("categoryId") ?: "") }
    var name by remember { mutableStateOf(initial?.str("name") ?: "") }
    var brand by remember { mutableStateOf(initial?.str("brand") ?: "") }
    var model by remember { mutableStateOf(initial?.str("model") ?: "") }
    var serial by remember { mutableStateOf(initial?.str("serialNumber") ?: "") }
    var ip by remember { mutableStateOf(initial?.str("ipAddress") ?: "") }
    var status by remember { mutableStateOf(initial?.optString("status")?.takeIf { it.isNotBlank() && it != "null" } ?: "ACTIVE") }
    var notes by remember { mutableStateOf(initial?.str("notes") ?: "") }

    fun save() {
        busy = true; err = null
        val body = JSONObject().put("clientId", clientId).put("categoryId", categoryId).put("name", name).put("status", status)
            .put("brand", brand).put("model", model).put("serialNumber", serial).put("ipAddress", ip).put("notes", notes)
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { api.saveAsset(initial?.optString("id")?.ifBlank { null }, body) } }
                .onSuccess { onSaved() }.onFailure { err = it.message }
            busy = false
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        SubHeader(if (initial == null) "Add item" else "Edit item", onCancel)
        err?.let { Text(it, color = Red); Spacer(Modifier.height(8.dp)) }
        Selector("Client *", clients, clientId) { clientId = it }
        Spacer(Modifier.height(10.dp))
        Selector("Category *", categories, categoryId) { categoryId = it }
        Spacer(Modifier.height(10.dp))
        Field("Name *", name) { name = it }
        Field("Brand", brand) { brand = it }
        Field("Model", model) { model = it }
        Field("Serial number", serial) { serial = it }
        Field("IP address", ip) { ip = it }
        Spacer(Modifier.height(10.dp))
        Selector("Status *", listOf("ACTIVE" to "Active", "FAULTY" to "Faulty", "RETIRED" to "Retired"), status) { status = it }
        Spacer(Modifier.height(10.dp))
        Field("Notes", notes) { notes = it }
        Spacer(Modifier.height(14.dp))
        GradientButton(if (busy) "Saving…" else "Save", GreenGrad, Modifier.fillMaxWidth(),
            !busy && clientId.isNotBlank() && categoryId.isNotBlank() && name.isNotBlank()) { save() }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun Field(label: String, value: String, onChange: (String) -> Unit) {
    OutlinedTextField(value, onChange, label = { Text(label) }, singleLine = true, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
    Spacer(Modifier.height(8.dp))
}

// ───────── Client credentials ─────────

@Composable
private fun CredentialsScreen(api: Api, canWrite: Boolean, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    val clip = LocalClipboardManager.current
    val context = LocalContext.current
    var query by remember { mutableStateOf("") }
    var submitted by remember { mutableStateOf("") }
    var tick by remember { mutableStateOf(0) }
    var revealed by remember { mutableStateOf(mapOf<String, String>()) }
    var editing by remember { mutableStateOf<JSONObject?>(null) }
    var adding by remember { mutableStateOf(false) }
    val data = produceState<Result<JSONArray>?>(null, submitted, tick) { value = runCatching { withContext(Dispatchers.IO) { api.credentials(submitted) } } }
    val clients = produceState<List<Pair<String, String>>>(emptyList()) {
        value = runCatching { withContext(Dispatchers.IO) { api.options("clients").pairs() } }.getOrDefault(emptyList())
    }

    if (adding || editing != null) {
        CredForm(api, editing, clients.value, onCancel = { adding = false; editing = null }) { adding = false; editing = null; tick++ }
        return
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        SubHeader("Client credentials", onBack)
        if (canWrite) { GradientButton("＋ Add credential", VioletGrad, Modifier.fillMaxWidth()) { adding = true }; Spacer(Modifier.height(10.dp)) }
        OutlinedTextField(query, { query = it }, label = { Text("Search (label, host, user, client…)") }, singleLine = true,
            shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        GradientButton("Search", VioletGrad, Modifier.fillMaxWidth()) { submitted = query.trim() }
        Spacer(Modifier.height(12.dp))
        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                val items = res.getOrThrow().objs()
                if (items.isEmpty()) Text("No credentials", color = Muted)
                items.take(100).forEach { c ->
                    val id = c.optString("id")
                    Elevated(Modifier.padding(bottom = 10.dp)) {
                        Column(Modifier.padding(14.dp)) {
                            Row {
                                Column(Modifier.weight(1f)) {
                                    Text(c.optString("label"), fontWeight = FontWeight.Bold)
                                    Text(c.optJSONObject("client")?.optString("legalName") ?: "", color = Indigo, fontSize = 12.sp)
                                }
                                if (canWrite) TextButton(onClick = { editing = c }) { Text("Edit") }
                            }
                            c.str("host").takeIf { it.isNotBlank() }?.let { Text("Host: $it", fontSize = 13.sp, color = Muted) }
                            c.str("username").takeIf { it.isNotBlank() }?.let { Text("User: $it", fontSize = 13.sp, color = Muted) }
                            Spacer(Modifier.height(6.dp))
                            val pw = revealed[id]
                            if (pw == null) {
                                TextButton(onClick = {
                                    scope.launch {
                                        runCatching { withContext(Dispatchers.IO) { api.revealCredential(id) } }
                                            .onSuccess { revealed = revealed + (id to it) }
                                            .onFailure { Toast.makeText(context, it.message, Toast.LENGTH_SHORT).show() }
                                    }
                                }) { Text("🔓 Reveal password") }
                            } else {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Text(pw, fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
                                    TextButton(onClick = { clip.setText(AnnotatedString(pw)); Toast.makeText(context, "Copied", Toast.LENGTH_SHORT).show() }) { Text("Copy") }
                                }
                            }
                        }
                    }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun CredForm(api: Api, initial: JSONObject?, clients: List<Pair<String, String>>, onCancel: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    var clientId by remember { mutableStateOf(initial?.optString("clientId") ?: "") }
    var label by remember { mutableStateOf(initial?.str("label") ?: "") }
    var host by remember { mutableStateOf(initial?.str("host") ?: "") }
    var username by remember { mutableStateOf(initial?.str("username") ?: "") }
    var password by remember { mutableStateOf("") }
    var notes by remember { mutableStateOf(initial?.str("notes") ?: "") }

    fun save() {
        busy = true; err = null
        val body = JSONObject().put("label", label).put("host", host).put("username", username).put("notes", notes)
        if (initial == null) body.put("clientId", clientId)
        if (password.isNotBlank()) body.put("password", password) // omitted on edit = keep existing
        scope.launch {
            runCatching { withContext(Dispatchers.IO) { api.saveCredential(initial?.optString("id")?.ifBlank { null }, body) } }
                .onSuccess { onSaved() }.onFailure { err = it.message }
            busy = false
        }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        SubHeader(if (initial == null) "Add credential" else "Edit credential", onCancel)
        err?.let { Text(it, color = Red); Spacer(Modifier.height(8.dp)) }
        if (initial == null) { Selector("Client *", clients, clientId) { clientId = it }; Spacer(Modifier.height(10.dp)) }
        Field("Label *", label) { label = it }
        Field("Host / URL", host) { host = it }
        Field("Username", username) { username = it }
        OutlinedTextField(password, { password = it }, label = { Text(if (initial == null) "Password" else "New password (blank = keep)") },
            singleLine = true, visualTransformation = PasswordVisualTransformation(), shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(8.dp))
        Field("Notes", notes) { notes = it }
        Spacer(Modifier.height(14.dp))
        GradientButton(if (busy) "Saving…" else "Save", VioletGrad, Modifier.fillMaxWidth(),
            !busy && label.isNotBlank() && (initial != null || clientId.isNotBlank())) { save() }
        Spacer(Modifier.height(24.dp))
    }
}

// ───────── Notes (public / private) ─────────

@Composable
private fun NotesScreen(api: Api, onBack: () -> Unit) {
    var body by remember { mutableStateOf("") }
    var isPrivate by remember { mutableStateOf(true) } // private by default
    var busy by remember { mutableStateOf(false) }
    var tick by remember { mutableStateOf(0) }
    val scope = rememberCoroutineScope()
    val data = produceState<Result<JSONArray>?>(null, tick) { value = runCatching { withContext(Dispatchers.IO) { api.notes() } } }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        SubHeader("Notes", onBack)
        Elevated(Modifier.padding(bottom = 12.dp)) {
            Column(Modifier.padding(14.dp)) {
                OutlinedTextField(body, { body = it }, label = { Text("Write a note…") }, minLines = 2,
                    shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(isPrivate, { isPrivate = it })
                    Text(if (isPrivate) "🔒 Private — only me" else "🌍 Public — everyone", color = Muted)
                }
                GradientButton("Add note", GreenGrad, Modifier.fillMaxWidth(), body.isNotBlank() && !busy) {
                    busy = true
                    scope.launch {
                        runCatching { withContext(Dispatchers.IO) { api.createNote(body.trim(), isPrivate) } }
                        body = ""; isPrivate = false; busy = false; tick++
                    }
                }
            }
        }
        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                val items = res.getOrThrow().objs()
                if (items.isEmpty()) Text("No notes yet", color = Muted)
                items.forEach { n ->
                    Elevated(Modifier.padding(bottom = 10.dp)) {
                        Column(Modifier.padding(14.dp)) {
                            Text(n.optString("body"))
                            Spacer(Modifier.height(6.dp))
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                                Text((if (n.optBoolean("isPrivate")) "🔒 Private" else "🌍 Public") + " · " + n.optString("authorName"), fontSize = 12.sp, color = Muted)
                                if (n.optBoolean("mine")) Text("Delete", color = Red, fontSize = 13.sp, modifier = Modifier.clickable {
                                    scope.launch { runCatching { withContext(Dispatchers.IO) { api.deleteNote(n.getString("id")) } }; tick++ }
                                })
                            }
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

// ───────── Tasks ─────────

@Composable
private fun TasksScreen(api: Api) {
    val data = produceState<Result<JSONArray>?>(null) { value = runCatching { withContext(Dispatchers.IO) { api.tasksOpen() } } }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("My tasks", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                val tasks = res.getOrThrow()
                Elevated {
                    Column(Modifier.padding(16.dp)) {
                        SectionTitle("Open", "${tasks.length()}")
                        if (tasks.length() == 0) Text("Nothing open 🎉", color = Muted)
                        tasks.objs().forEach { TaskRow(it); Divider(color = Bg) }
                    }
                }
            }
        }
    }
}

// ───────── Profile ─────────

@Composable
private fun ProfileScreen(ctx: JSONObject, onLogout: () -> Unit) {
    val context = LocalContext.current
    val user = ctx.optJSONObject("user")
    val roles = (user?.optJSONArray("roles") ?: JSONArray()).strs().joinToString(", ")
    var askPw by remember { mutableStateOf(false) }
    var pw by remember { mutableStateOf("") }
    var pwErr by remember { mutableStateOf<String?>(null) }
    var askOut by remember { mutableStateOf(false) }
    var outPw by remember { mutableStateOf("") }
    var outErr by remember { mutableStateOf<String?>(null) }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("Profile", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        Elevated {
            Column(Modifier.padding(16.dp)) {
                Text(user?.optString("name") ?: "Me", fontWeight = FontWeight.Bold, fontSize = 18.sp)
                Text(roles.ifBlank { "—" }, color = Muted)
                Text(ctx.optJSONObject("tenant")?.optString("name") ?: "", color = Muted, fontSize = 13.sp)
                Text(SERVER, color = Muted, fontSize = 12.sp)
            }
        }
        Spacer(Modifier.height(16.dp))
        Elevated {
            Column(Modifier.padding(16.dp)) {
                SectionTitle("Uninstall protection", null)
                Text("This app is protected from being uninstalled. Enter the admin password to allow removing it.", color = Muted, fontSize = 13.sp)
                Spacer(Modifier.height(10.dp))
                if (!askPw) {
                    OutlinedButton(onClick = { askPw = true }, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) { Text("Disable uninstall protection") }
                } else {
                    OutlinedTextField(pw, { pw = it }, label = { Text("Admin password") }, singleLine = true,
                        visualTransformation = PasswordVisualTransformation(), shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                    pwErr?.let { Spacer(Modifier.height(6.dp)); Text(it, color = Red) }
                    Spacer(Modifier.height(10.dp))
                    GradientButton("Confirm", AmberGrad, Modifier.fillMaxWidth()) {
                        if (sha256(pw) == UNINSTALL_PASSWORD_SHA256) {
                            val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
                            runCatching { dpm.removeActiveAdmin(adminComponent(context)) }
                            Toast.makeText(context, "Protection off — you can now uninstall the app.", Toast.LENGTH_LONG).show()
                            askPw = false; pw = ""; pwErr = null
                        } else pwErr = "Wrong password"
                    }
                }
            }
        }
        Spacer(Modifier.height(16.dp))
        Elevated {
            Column(Modifier.padding(16.dp)) {
                SectionTitle("Sign out", null)
                if (!askOut) {
                    GradientButton("Sign out", BlueGrad, Modifier.fillMaxWidth()) { askOut = true }
                } else {
                    Text("Enter the sign-out password.", color = Muted, fontSize = 13.sp)
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(outPw, { outPw = it }, label = { Text("Sign-out password") }, singleLine = true,
                        visualTransformation = PasswordVisualTransformation(), shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth())
                    outErr?.let { Spacer(Modifier.height(6.dp)); Text(it, color = Red) }
                    Spacer(Modifier.height(10.dp))
                    GradientButton("Confirm sign out", BlueGrad, Modifier.fillMaxWidth()) {
                        if (sha256(outPw) == SIGNOUT_PASSWORD_SHA256) onLogout() else outErr = "Wrong password"
                    }
                }
            }
        }
        Spacer(Modifier.height(24.dp))
    }
}

// ───────── Chat (1:1 direct messages) ─────────

@Composable
private fun ChatScreen(api: Api) {
    var open by remember { mutableStateOf<Pair<String, String>?>(null) } // threadId → peer name
    val o = open
    if (o == null) ChatList(api) { id, name -> open = id to name }
    else ChatThread(api, o.first, o.second) { open = null }
}

@Composable
private fun ChatList(api: Api, onOpen: (String, String) -> Unit) {
    val scope = rememberCoroutineScope()
    var threads by remember { mutableStateOf<List<JSONObject>?>(null) }
    var contacts by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var err by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(Unit) {
        while (isActive) {
            runCatching { withContext(Dispatchers.IO) { api.chatThreads() } }
                .onSuccess { threads = it.objs(); err = null }
                .onFailure { e -> err = e.message; if (threads == null) threads = emptyList() }
            runCatching { withContext(Dispatchers.IO) { api.chatContacts() } }.onSuccess { contacts = it.objs() }
            delay(15000)
        }
    }

    val t = threads ?: return CenterLoading()
    val openPeers = t.mapNotNull { it.optJSONObject("peer")?.str("userId") }.toSet()
    val fresh = contacts.filter { it.str("userId") !in openPeers }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("Messages", fontSize = 24.sp, fontWeight = FontWeight.Bold, color = Ink)
        err?.let { Spacer(Modifier.height(6.dp)); Text(it, color = Red, fontSize = 13.sp) }
        Spacer(Modifier.height(12.dp))
        if (t.isEmpty() && fresh.isEmpty()) Text("No conversations yet.", color = Muted)
        t.forEach { th ->
            val name = th.optJSONObject("peer")?.str("name")?.takeIf { it.isNotBlank() } ?: "Unknown"
            val last = th.optJSONObject("lastMessage")
            val preview = last?.let { (if (it.optBoolean("mine")) "You: " else "") + it.str("body") }
            ChatRow(name, preview, th.optInt("unread")) { onOpen(th.getString("id"), name) }
        }
        if (fresh.isNotEmpty()) {
            Spacer(Modifier.height(16.dp))
            Text("START A CHAT", color = Muted, fontSize = 12.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(8.dp))
            fresh.forEach { c ->
                val name = c.str("name").takeIf { it.isNotBlank() } ?: "User"
                ChatRow(name, c.str("designation").takeIf { it.isNotBlank() }, 0) {
                    scope.launch {
                        val r = runCatching { withContext(Dispatchers.IO) { api.chatOpen(c.getString("userId")) } }.getOrNull()
                        if (r != null) onOpen(r.getString("id"), name) else err = "Could not open chat"
                    }
                }
            }
        }
    }
}

@Composable
private fun ChatRow(name: String, subtitle: String?, unread: Int, onClick: () -> Unit) {
    Elevated(Modifier.padding(bottom = 10.dp)) {
        Row(Modifier.clickable { onClick() }.padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(42.dp).clip(CircleShape).background(BlueGrad), contentAlignment = Alignment.Center) {
                Text(name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.Bold)
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(name, fontWeight = if (unread > 0) FontWeight.ExtraBold else FontWeight.Bold, color = Ink)
                subtitle?.let { Text(it, color = Muted, fontSize = 13.sp, maxLines = 1) }
            }
            if (unread > 0) {
                Spacer(Modifier.width(8.dp))
                Box(Modifier.size(24.dp).clip(CircleShape).background(Blue), contentAlignment = Alignment.Center) {
                    Text(unread.toString(), color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            }
        }
    }
}

@Composable
private fun ChatThread(api: Api, threadId: String, peerName: String, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    var messages by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    val seen = remember { mutableSetOf<String>() }
    var text by remember { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val scroll = rememberScrollState()

    fun merge(arr: JSONArray) {
        val add = arr.objs().filter { seen.add(it.getString("id")) }
        if (add.isNotEmpty()) messages = (messages + add).sortedBy { it.optString("createdAt") }
    }

    LaunchedEffect(threadId) {
        while (isActive) {
            val after = messages.lastOrNull()?.optString("createdAt")?.takeIf { it.isNotBlank() }
            runCatching { withContext(Dispatchers.IO) { api.chatMessages(threadId, after) } }
                .onSuccess { merge(it.optJSONArray("messages") ?: JSONArray()); err = null }
                .onFailure { err = it.message }
            delay(4000)
        }
    }
    LaunchedEffect(messages.size) { scroll.animateScrollTo(scroll.maxValue) }

    Column(Modifier.fillMaxSize().imePadding()) {
        Row(Modifier.fillMaxWidth().padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("←", fontSize = 24.sp, color = Indigo, modifier = Modifier.clickable { onBack() })
            Spacer(Modifier.width(12.dp))
            Text(peerName, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Ink)
        }
        err?.let { Text(it, color = Red, fontSize = 13.sp, modifier = Modifier.padding(horizontal = 16.dp)) }
        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(horizontal = 16.dp)) {
            if (messages.isEmpty()) { Spacer(Modifier.height(24.dp)); Text("No messages yet — say hello.", color = Muted) }
            messages.forEach { m ->
                val mine = m.optBoolean("mine")
                Row(Modifier.fillMaxWidth().padding(vertical = 3.dp), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                    Box(Modifier.widthIn(max = 280.dp).clip(RoundedCornerShape(14.dp)).background(if (mine) Blue else Color.White).padding(horizontal = 12.dp, vertical = 8.dp)) {
                        Text(m.str("body"), color = if (mine) Color.White else Ink)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
        Row(Modifier.fillMaxWidth().background(Color.White).padding(10.dp), verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(text, { text = it }, placeholder = { Text("Type a message…") }, modifier = Modifier.weight(1f), shape = RoundedCornerShape(18.dp), maxLines = 4)
            Spacer(Modifier.width(8.dp))
            GradientButton("Send", BlueGrad, Modifier.width(96.dp), enabled = text.isNotBlank() && !sending) {
                val body = text.trim()
                if (body.isNotEmpty() && !sending) {
                    sending = true
                    scope.launch {
                        val m = runCatching { withContext(Dispatchers.IO) { api.chatSend(threadId, body) } }.getOrNull()
                        if (m != null) { merge(JSONArray().put(m)); text = "" } else err = "Could not send"
                        sending = false
                    }
                }
            }
        }
    }
}
