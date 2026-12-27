package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.Text
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.data.ApiError
import com.cadicarp.silo.tv.data.Device
import com.cadicarp.silo.tv.data.LoginResult
import com.cadicarp.silo.tv.data.PairPoll
import com.cadicarp.silo.tv.data.Pairing
import com.cadicarp.silo.tv.data.Profile
import com.cadicarp.silo.tv.data.Profiles
import com.cadicarp.silo.tv.data.SelectResult
import com.cadicarp.silo.tv.data.Status
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
private fun Centered(content: @Composable () -> Unit) {
    Box(Modifier.fillMaxSize().padding(48.dp), contentAlignment = Alignment.Center) {
        Column(Modifier.width(600.dp)) { content() }
    }
}

@Composable
private fun Heading(text: String) {
    Title(text, 34.sp)
    Spacer(Modifier.height(10.dp))
}

/** Enter the address of a Silo server and check that it answers. */
@Composable
fun ServerScreen(onConnected: () -> Unit) {
    var address by remember { mutableStateOf(App.settings.server.ifEmpty { "http://" }) }
    var error by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }

    fun connect() {
        if (busy) return
        var a = address.trim().trimEnd('/')
        if (!a.startsWith("http://", true) && !a.startsWith("https://", true)) a = "http://$a"
        busy = true
        error = "Connecting…"
        scope.launch {
            // Try the address as typed, then with Silo's default port.
            val candidates = buildList {
                add(a)
                val hostPart = a.substringAfter("://").substringBefore('/')
                if (a.startsWith("http://", true) && !hostPart.contains(':')) add(a.replaceFirst(hostPart, "$hostPart:8096"))
            }
            var lastError = ""
            for (c in candidates) {
                try {
                    val s: Status = App.api.json.decodeFromString(App.api.raw("GET", "/api/status", base = c))
                    if (s.name != "Silo") { lastError = "That address answered, but it isn't a Silo server."; continue }
                    if (c != App.settings.server) App.settings.token = ""
                    App.settings.server = c
                    s.theme?.let { useTheme(it, App.settings) }
                    busy = false
                    onConnected()
                    return@launch
                } catch (e: Exception) {
                    lastError = e.message ?: "Couldn't connect"
                }
            }
            error = lastError
            busy = false
        }
    }

    Centered {
        Heading("Connect to your Silo server")
        Text(
            "Enter the address you use in a browser, for example http://192.168.1.20:8096 or https://silo.example.com",
            color = Muted, fontSize = 15.sp,
        )
        Spacer(Modifier.height(24.dp))
        Field(address, { address = it }, "Server address", Modifier.focusRequester(focus), keyboard = KeyboardType.Uri, imeAction = ImeAction.Go, onDone = ::connect)
        Spacer(Modifier.height(20.dp))
        SiloButton("Connect", ::connect, primary = true)
        Spacer(Modifier.height(16.dp))
        Text(error, color = if (error == "Connecting…") Muted else Color(0xFFEF6A5B), fontSize = 15.sp)
    }
}

/** Sign in with a code typed on a phone or computer, or with a username and password. */
@Composable
fun SignInScreen(onSignedIn: () -> Unit, onChangeServer: () -> Unit) {
    var pairing by remember { mutableStateOf<Pairing?>(null) }
    var codeError by remember { mutableStateOf("") }
    var codeRound by remember { mutableIntStateOf(0) }
    var usePassword by remember { mutableStateOf(false) }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()

    fun signedIn(token: String) {
        App.settings.token = token
        onSignedIn()
    }

    // Get a code and wait for someone to enter it on the web.
    LaunchedEffect(codeRound, usePassword) {
        if (usePassword) return@LaunchedEffect
        try {
            val p: Pairing = App.api.post("/api/devices/pair", mapOf("device" to Device.name))
            pairing = p
            codeError = ""
            while (true) {
                delay(p.interval.coerceAtLeast(2) * 1000L)
                try {
                    val r: PairPoll = App.api.post("/api/devices/pair/poll", mapOf("code" to p.code, "secret" to p.secret))
                    if (r.status == "linked" && r.token != null) {
                        signedIn(r.token)
                        return@LaunchedEffect
                    }
                } catch (e: ApiError) {
                    if (e.status == 404) { codeRound++; return@LaunchedEffect }
                }
            }
        } catch (e: ApiError) {
            pairing = null
            codeError = "Sign in with your username and password. (${e.message})"
        }
    }

    fun login() {
        if (username.isBlank() || password.isEmpty()) { error = "Enter your username and password."; return }
        error = "Signing in…"
        scope.launch {
            try {
                val r: LoginResult = App.api.post("/api/login", mapOf("username" to username.trim(), "password" to password, "device" to Device.name))
                signedIn(r.token)
            } catch (e: ApiError) {
                error = e.message ?: "Couldn't sign in"
            }
        }
    }

    Centered {
        Heading("Sign in to Silo")
        Text("Server: ${App.settings.server}", color = Muted, fontSize = 14.sp)
        Spacer(Modifier.height(24.dp))
        if (!usePassword) {
            val p = pairing
            if (p != null) {
                Text("On your phone or computer, open ${App.settings.server}/#/link (or Account › Enter a TV code in Silo) and type this code:", color = TextColor, fontSize = 17.sp)
                Spacer(Modifier.height(18.dp))
                Text(
                    p.code.chunked(3).joinToString(" "),
                    color = Accent, fontSize = 48.sp, fontWeight = FontWeight.Bold, letterSpacing = 6.sp,
                    modifier = Modifier.background(Panel, RoundedCornerShape(12.dp)).padding(horizontal = 28.dp, vertical = 10.dp),
                )
                Spacer(Modifier.height(12.dp))
                Text("Waiting for the code… It works for 10 minutes.", color = Muted, fontSize = 14.sp)
            } else {
                Text(codeError.ifEmpty { "Getting a code…" }, color = Muted, fontSize = 16.sp)
            }
            Spacer(Modifier.height(26.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                val focus = remember { FocusRequester() }
                LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
                SiloButton("Sign in with password", { usePassword = true; error = "" }, Modifier.focusRequester(focus), primary = true)
                SiloButton("New code", { codeRound++ })
                SiloButton("Change server", onChangeServer)
            }
        } else {
            val focus = remember { FocusRequester() }
            LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
            Field(username, { username = it }, "Username", Modifier.focusRequester(focus), imeAction = ImeAction.Next)
            Spacer(Modifier.height(14.dp))
            Field(password, { password = it }, "Password", password = true, imeAction = ImeAction.Done, onDone = ::login)
            Spacer(Modifier.height(20.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                SiloButton("Sign in", ::login, primary = true)
                SiloButton("Use a code instead", { usePassword = false })
                SiloButton("Change server", onChangeServer)
            }
            Spacer(Modifier.height(14.dp))
            Text(error, color = if (error == "Signing in…") Muted else Color(0xFFEF6A5B), fontSize = 15.sp)
        }
    }
}

/** "Who's watching?" for accounts with several profiles. */
@Composable
fun ProfilesScreen(onChosen: () -> Unit) {
    var profiles by remember { mutableStateOf<List<Profile>?>(null) }
    var error by remember { mutableStateOf("") }
    var pinFor by remember { mutableStateOf<Profile?>(null) }
    var pin by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()

    LaunchedEffect(Unit) {
        try { profiles = App.api.get<Profiles>("/api/profiles").profiles } catch (e: ApiError) { error = e.message ?: "" }
    }

    fun choose(p: Profile, withPin: String? = null) {
        if (p.hasPin && !p.current && withPin == null) { pinFor = p; pin = ""; error = ""; return }
        scope.launch {
            try {
                val r: SelectResult = App.api.post("/api/profiles/${p.id}/select", mapOf("pin" to withPin))
                r.token?.let { App.settings.token = it }
                onChosen()
            } catch (e: ApiError) {
                error = e.message ?: "Couldn't switch profile"
            }
        }
    }

    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        SeasonScene(Modifier.align(Alignment.BottomEnd))
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            val forPin = pinFor
            if (forPin != null) {
                Heading("PIN for ${forPin.name}")
                val focus = remember { FocusRequester() }
                LaunchedEffect(forPin) { runCatching { focus.requestFocus() } }
                Field(pin, { v -> pin = v.filter { it.isDigit() }.take(8) }, "4-digit PIN", Modifier.width(260.dp).focusRequester(focus),
                    password = true, keyboard = KeyboardType.NumberPassword, onDone = { choose(forPin, pin) })
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SiloButton("OK", { choose(forPin, pin) }, primary = true)
                    SiloButton("Cancel", { pinFor = null })
                }
            } else {
                Heading("Who's watching?")
                Spacer(Modifier.height(20.dp))
                val list = profiles
                if (list == null) Text(error.ifEmpty { "Loading…" }, color = Muted)
                else Row(horizontalArrangement = Arrangement.spacedBy(28.dp)) {
                    list.forEachIndexed { i, p ->
                        val focus = remember { FocusRequester() }
                        if (i == 0) LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Card(
                                onClick = { choose(p) },
                                modifier = Modifier.size(96.dp).focusRequester(focus),
                                shape = CardDefaults.shape(CircleShape),
                                border = CardDefaults.border(focusedBorder = Border(BorderStroke(4.dp, Accent), shape = CircleShape)),
                                colors = CardDefaults.colors(containerColor = profileColor(p)),
                            ) {
                                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                    Text(p.avatar?.takeIf { it.isNotBlank() && it.length <= 4 } ?: p.name.take(1).uppercase(), fontSize = 38.sp, color = Color.White, fontWeight = FontWeight.Bold)
                                }
                            }
                            Spacer(Modifier.height(10.dp))
                            Text(p.name + if (p.hasPin) "  🔒" else "", color = TextColor, fontSize = 16.sp)
                            if (p.kid) Text("Kids", color = Muted, fontSize = 13.sp)
                        }
                    }
                }
            }
            Spacer(Modifier.height(16.dp))
            if (error.isNotEmpty()) Text(error, color = Color(0xFFEF6A5B), fontSize = 15.sp)
        }
    }
}

private fun profileColor(p: Profile): Color =
    p.color?.let { runCatching { Color(android.graphics.Color.parseColor(it)) }.getOrNull() }
        ?: listOf(Color(0xFF3A6EA5), Color(0xFF8E5BA8), Color(0xFF3F8F6B), Color(0xFFB5523B), Color(0xFF8A7A2E))[(p.id % 5).toInt()]
