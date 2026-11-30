package com.nexusrajan.sbge

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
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
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

private val Blue = Color(0xFF1E3A8A)
private val Green = Color(0xFF15803D)
private val Amber = Color(0xFFD97706)
private val Red = Color(0xFFB91C1C)
private val Bg = Color(0xFFF1F5F9)
private val Muted = Color(0xFF64748B)

private fun JSONArray.objs(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

private val PUNCH_LABELS = mapOf(
    "PUNCH_IN" to "Check In", "PUNCH_OUT" to "Check Out", "BREAK_START" to "Start break", "BREAK_END" to "End break",
)

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = lightColorScheme(primary = Blue, background = Bg, surface = Color.White)) {
        Surface(Modifier.fillMaxSize(), color = Bg) { content() }
    }
}

@Composable
private fun CenterLoading() {
    Box(Modifier.fillMaxSize().padding(32.dp), Alignment.Center) { CircularProgressIndicator() }
}

// ───────── Root ─────────

@Composable
fun AppRoot(api: Api, onSignedIn: () -> Unit, onSignedOut: () -> Unit) {
    val scope = rememberCoroutineScope()
    var booting by remember { mutableStateOf(true) }
    var ctx by remember { mutableStateOf<JSONObject?>(null) }

    val boot = produceState<Boolean>(false) {
        val ok = runCatching { withContext(Dispatchers.IO) { api.isLoggedIn() } }.getOrDefault(false)
        if (ok) ctx = runCatching { withContext(Dispatchers.IO) { api.context() } }.getOrNull()
        if (ctx != null) onSignedIn()
        booting = false
        value = true
    }

    AppTheme {
        when {
            booting && !boot.value -> CenterLoading()
            ctx == null -> LoginScreen(api) { loaded -> ctx = loaded; onSignedIn() }
            else -> MainScaffold(api, ctx!!) {
                scope.launch {
                    runCatching { withContext(Dispatchers.IO) { api.logout() } }
                    ctx = null; onSignedOut()
                }
            }
        }
    }
}

@Composable
private fun LoginScreen(api: Api, onDone: (JSONObject) -> Unit) {
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    Column(Modifier.fillMaxSize().padding(24.dp), verticalArrangement = Arrangement.Center) {
        Text("Nexus SBG - E", fontSize = 26.sp, fontWeight = FontWeight.Bold, color = Blue)
        Text("Employee sign in", color = Muted)
        Spacer(Modifier.height(24.dp))
        OutlinedTextField(email, { email = it }, label = { Text("Email or username") }, singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email), modifier = Modifier.fillMaxWidth())
        Spacer(Modifier.height(12.dp))
        OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
        if (err != null) { Spacer(Modifier.height(8.dp)); Text(err!!, color = Red) }
        Spacer(Modifier.height(20.dp))
        Button(
            onClick = {
                busy = true; err = null
                scope.launch {
                    try {
                        val ctx = withContext(Dispatchers.IO) { api.login(email.trim(), password); api.context() }
                        onDone(ctx)
                    } catch (e: Exception) { err = e.message ?: "Sign in failed"; busy = false }
                }
            },
            enabled = !busy && email.isNotBlank() && password.isNotBlank(),
            modifier = Modifier.fillMaxWidth().height(50.dp),
        ) { Text(if (busy) "Signing in…" else "Sign in") }
    }
}

// ───────── Main scaffold with bottom navigation ─────────

@Composable
private fun MainScaffold(api: Api, ctx: JSONObject, onLogout: () -> Unit) {
    val permSet = (ctx.optJSONArray("permissions") ?: JSONArray()).let { a -> (0 until a.length()).map { a.getString(it) }.toSet() }
    val employee = ctx.optJSONObject("employee")
    val firstName = employee?.optString("firstName")?.takeIf { it.isNotBlank() }
        ?: ctx.optJSONObject("user")?.optString("name")?.substringBefore(" ") ?: "there"

    data class Tab(val key: String, val label: String, val icon: String, val show: Boolean)
    val tabs = listOf(
        Tab("home", "Home", "🏠", true),
        Tab("checkin", "Check In", "📍", permSet.contains("attendance.self")),
        Tab("visits", "Visits", "🏢", permSet.contains("visits.self")),
        Tab("tasks", "Tasks", "✅", true),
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
                        label = { Text(t.label, fontSize = 11.sp) },
                    )
                }
            }
        },
    ) { pad ->
        Box(Modifier.padding(pad)) {
            when (current) {
                "home" -> HomeScreen(api, firstName) { current = "visits" }
                "checkin" -> CheckInScreen(api)
                "visits" -> VisitsScreen(api)
                "tasks" -> TasksScreen(api)
                else -> ProfileScreen(ctx, onLogout)
            }
        }
    }
}

// ───────── Home ─────────

@Composable
private fun HomeScreen(api: Api, firstName: String, goVisits: () -> Unit) {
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
            runCatching { withContext(Dispatchers.IO) { api.punch(action, f?.first, f?.second, f?.third) } }
                .onFailure { err = it.message }
            busy = false; tick++
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        GreetingRow(firstName)
        Spacer(Modifier.height(12.dp))
        GpsBanner()
        Spacer(Modifier.height(12.dp))
        err?.let { Text(it, color = Red); Spacer(Modifier.height(8.dp)) }

        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) {
                Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red)
            } else {
                val (att, visits, tasks) = res.getOrThrow()
                val next = (att.optJSONArray("next") ?: JSONArray()).let { a -> (0 until a.length()).map { a.getString(it) } }
                val days = att.optJSONArray("days") ?: JSONArray()
                val minutes = if (days.length() > 0) days.getJSONObject(0).optInt("minutes") else 0
                val punchedIn = next.contains("PUNCH_OUT")
                val today = localDate(nowIso())
                val todaysVisits = visits.objs().filter { localDate(it.optString("checkInAt")) == today }

                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    StatCard(Modifier.weight(1f), if (punchedIn) "IN" else "OUT", "status")
                    StatCard(Modifier.weight(1f), hoursMinutes(minutes), "worked")
                    StatCard(Modifier.weight(1f), todaysVisits.size.toString(), "visits")
                }
                Spacer(Modifier.height(14.dp))
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    next.filter { it == "PUNCH_IN" || it == "PUNCH_OUT" }.forEach { a ->
                        Button(onClick = { punch(a) }, enabled = !busy, modifier = Modifier.weight(1f).height(52.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = if (a == "PUNCH_OUT") Blue else Green)) {
                            Text("📍 ${PUNCH_LABELS[a]}", fontSize = 16.sp)
                        }
                    }
                    OutlinedButton(onClick = goVisits, modifier = Modifier.weight(1f).height(52.dp)) { Text("📋 Start Visit") }
                }
                next.filter { it.startsWith("BREAK") }.forEach { a ->
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(onClick = { punch(a) }, enabled = !busy, modifier = Modifier.fillMaxWidth()) { Text(PUNCH_LABELS[a] ?: a) }
                }

                Spacer(Modifier.height(16.dp))
                SectionCard("Today's tasks", "${tasks.length()} open") {
                    if (tasks.length() == 0) Text("No open tasks", color = Muted)
                    tasks.objs().take(4).forEach { TaskRow(it) }
                }
                Spacer(Modifier.height(12.dp))
                SectionCard("Today's visits", null) {
                    if (todaysVisits.isEmpty()) Text("No visits yet today", color = Muted)
                    todaysVisits.forEach { VisitRow(it) }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun GreetingRow(firstName: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("Good day,", color = Muted)
            Text(firstName, fontSize = 26.sp, fontWeight = FontWeight.Bold)
        }
        Box(Modifier.size(44.dp).background(Blue, CircleShape), Alignment.Center) {
            Text(firstName.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.Bold)
        }
    }
}

@Composable
private fun GpsBanner() {
    Row(
        Modifier.fillMaxWidth().background(Color(0xFFDCFCE7), RoundedCornerShape(10.dp)).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(8.dp).background(Green, CircleShape))
        Spacer(Modifier.width(8.dp))
        Text("Background GPS active · location sent every 60 s", color = Green, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun StatCard(modifier: Modifier, value: String, label: String) {
    Card(modifier, colors = CardDefaults.cardColors(containerColor = Color.White), elevation = CardDefaults.cardElevation(1.dp)) {
        Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(value, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Text(label, color = Muted, fontSize = 12.sp)
        }
    }
}

@Composable
private fun SectionCard(title: String, action: String?, content: @Composable () -> Unit) {
    Card(Modifier.fillMaxWidth(), colors = CardDefaults.cardColors(containerColor = Color.White), elevation = CardDefaults.cardElevation(1.dp)) {
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(title, fontWeight = FontWeight.Bold)
                action?.let { Text(it, color = Blue, fontSize = 13.sp) }
            }
            Spacer(Modifier.height(8.dp))
            content()
        }
    }
}

@Composable
private fun TaskRow(t: JSONObject) {
    val color = when (t.optString("priority")) { "HIGH", "URGENT" -> Red; "LOW" -> Green; else -> Amber }
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
        Box(Modifier.width(3.dp).height(36.dp).background(color, RoundedCornerShape(2.dp)))
        Spacer(Modifier.width(10.dp))
        Column {
            Text(t.optString("title"), fontWeight = FontWeight.Medium)
            val client = t.optString("client").takeIf { it.isNotBlank() && it != "null" } ?: "Internal"
            val due = t.optString("dueAt").takeIf { it.isNotBlank() && it != "null" }?.let { " · ${localDate(it)}" } ?: ""
            Text("$client$due", color = Muted, fontSize = 13.sp)
        }
    }
}

@Composable
private fun VisitRow(v: JSONObject) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).background(if (v.optString("status") == "APPROVED") Green else Amber, CircleShape))
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(v.optJSONObject("client")?.optString("legalName") ?: "Client", fontWeight = FontWeight.Medium)
            Text("${localTime(v.optString("checkInAt"))}${v.optString("checkOutAt").takeIf { it.isNotBlank() && it != "null" }?.let { "–${localTime(it)}" } ?: ""}",
                color = Muted, fontSize = 13.sp)
        }
        Text(v.optString("status"), color = Muted, fontSize = 12.sp)
    }
}

// ───────── Check In (attendance) ─────────

@Composable
private fun CheckInScreen(api: Api) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }
    val data = produceState<Result<JSONObject>?>(null, tick) {
        value = runCatching { withContext(Dispatchers.IO) { api.attendance() } }
    }
    fun punch(action: String) {
        busy = true; err = null
        scope.launch {
            val f = lastFix(context)
            runCatching { withContext(Dispatchers.IO) { api.punch(action, f?.first, f?.second, f?.third) } }.onFailure { err = it.message }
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
                val next = (att.optJSONArray("next") ?: JSONArray()).let { a -> (0 until a.length()).map { a.getString(it) } }
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    next.forEach { a ->
                        Button(onClick = { punch(a) }, enabled = !busy, modifier = Modifier.fillMaxWidth().height(52.dp),
                            colors = ButtonDefaults.buttonColors(containerColor = if (a == "PUNCH_OUT") Blue else if (a == "PUNCH_IN") Green else Muted)) {
                            Text("📍 ${PUNCH_LABELS[a] ?: a}", fontSize = 16.sp)
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
                SectionCard("Today", null) {
                    val events = (att.optJSONArray("events") ?: JSONArray()).objs().take(10)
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

// ───────── Visits ─────────

@Composable
private fun VisitsScreen(api: Api) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableStateOf(0) }
    var busy by remember { mutableStateOf(false) }
    var err by remember { mutableStateOf<String?>(null) }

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
            runCatching { withContext(Dispatchers.IO) { api.checkIn(locationId, workOrderId, f?.first, f?.second, f?.third, null) } }
                .onFailure { err = it.message }
            busy = false; locationId = ""; workOrderId = ""; tick++
        }
    }
    fun checkOut(id: String) {
        busy = true; err = null
        scope.launch {
            val f = lastFix(context)
            runCatching { withContext(Dispatchers.IO) { api.checkOut(id, description, f?.first, f?.second, f?.third) } }
                .onFailure { err = it.message }
            busy = false; description = ""; tick++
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
                    SectionCard("Visit in progress · ${open.optJSONObject("client")?.optString("legalName") ?: ""}", null) {
                        OutlinedTextField(description, { description = it }, label = { Text("Work performed") },
                            modifier = Modifier.fillMaxWidth(), minLines = 3)
                        Spacer(Modifier.height(10.dp))
                        Button(onClick = { checkOut(open.getString("id")) }, enabled = !busy && description.length >= 3,
                            modifier = Modifier.fillMaxWidth().height(50.dp)) { Text("Check out & submit") }
                    }
                } else {
                    SectionCard("Start a visit", null) {
                        Selector("Client site", locations.objs().map { it.getString("id") to "${it.optJSONObject("client")?.optString("legalName")} · ${it.optString("label")}" }, locationId) { locationId = it }
                        if (orders.length() > 0) {
                            Spacer(Modifier.height(10.dp))
                            Selector("Work order (optional)", listOf("" to "— none —") + orders.objs().map { it.getString("id") to "${it.optString("number")} · ${it.optString("title")}" }, workOrderId) { workOrderId = it }
                        }
                        Spacer(Modifier.height(10.dp))
                        Button(onClick = { checkIn() }, enabled = !busy && locationId.isNotBlank(),
                            modifier = Modifier.fillMaxWidth().height(50.dp)) { Text("📍 Check in (GPS)") }
                    }
                }
                Spacer(Modifier.height(14.dp))
                SectionCard("Recent visits", null) {
                    if (visits.length() == 0) Text("No visits yet", color = Muted)
                    visits.objs().take(15).forEach { VisitRow(it) }
                }
                Spacer(Modifier.height(24.dp))
            }
        }
    }
}

@Composable
private fun Selector(label: String, options: List<Pair<String, String>>, selected: String, onSelect: (String) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Text(label, color = Muted, fontSize = 13.sp)
    Box {
        OutlinedButton(onClick = { open = true }, modifier = Modifier.fillMaxWidth()) {
            Text(options.firstOrNull { it.first == selected }?.second ?: "— select —", maxLines = 1)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            options.forEach { (id, lbl) ->
                DropdownMenuItem(text = { Text(lbl) }, onClick = { onSelect(id); open = false })
            }
        }
    }
}

// ───────── Tasks ─────────

@Composable
private fun TasksScreen(api: Api) {
    val data = produceState<Result<JSONArray>?>(null) {
        value = runCatching { withContext(Dispatchers.IO) { api.tasksOpen() } }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp)) {
        Text("My tasks", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        when (val res = data.value) {
            null -> CenterLoading()
            else -> if (res.isFailure) Text("Could not load: ${res.exceptionOrNull()?.message}", color = Red) else {
                val tasks = res.getOrThrow()
                SectionCard("Open", "${tasks.length()}") {
                    if (tasks.length() == 0) Text("Nothing open 🎉", color = Muted)
                    tasks.objs().forEach { TaskRow(it); Divider(color = Bg) }
                }
            }
        }
    }
}

// ───────── Profile ─────────

@Composable
private fun ProfileScreen(ctx: JSONObject, onLogout: () -> Unit) {
    val user = ctx.optJSONObject("user")
    val roles = (user?.optJSONArray("roles") ?: JSONArray()).let { a -> (0 until a.length()).joinToString(", ") { a.getString(it) } }
    Column(Modifier.fillMaxSize().padding(16.dp)) {
        Text("Profile", fontSize = 22.sp, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(12.dp))
        SectionCard(user?.optString("name") ?: "Me", null) {
            Text(roles.ifBlank { "—" }, color = Muted)
            Text(ctx.optJSONObject("tenant")?.optString("name") ?: "", color = Muted, fontSize = 13.sp)
            Text(SERVER, color = Muted, fontSize = 12.sp)
        }
        Spacer(Modifier.height(20.dp))
        Button(onClick = onLogout, modifier = Modifier.fillMaxWidth().height(50.dp),
            colors = ButtonDefaults.buttonColors(containerColor = Red)) { Text("Sign out") }
    }
}
