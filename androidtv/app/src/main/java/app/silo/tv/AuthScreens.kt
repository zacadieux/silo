@file:OptIn(ExperimentalTvMaterial3Api::class)

package app.silo.tv

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Text
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** A text box styled for the TV. Press OK on it to bring up the on-screen keyboard. */
@Composable
fun TvTextField(
    value: String, onChange: (String) -> Unit, label: String, modifier: Modifier = Modifier,
    password: Boolean = false, keyboard: KeyboardType = KeyboardType.Uri, onDone: () -> Unit = {},
) {
    androidx.compose.material3.MaterialTheme(colorScheme = androidx.compose.material3.darkColorScheme(primary = Amber)) {
        androidx.compose.material3.OutlinedTextField(
            value = value,
            onValueChange = onChange,
            label = { androidx.compose.material3.Text(label) },
            singleLine = true,
            modifier = modifier.width(560.dp),
            visualTransformation = if (password) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else keyboard, imeAction = ImeAction.Done, autoCorrectEnabled = false),
            keyboardActions = KeyboardActions(onDone = { onDone() }),
        )
    }
}

// ---------- server address ----------

@Composable
fun ServerScreen(route: Route.Server) {
    var text by remember { mutableStateOf(Session.server.ifEmpty { "" }) }
    var error by remember { mutableStateOf(route.message) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val fieldFocus = remember { FocusRequester() }

    fun connect() {
        val url = normalizeServer(text)
        if (url.isEmpty()) { error = "Type your Silo server's address."; return }
        busy = true
        error = null
        scope.launch {
            try {
                val s = Api.status(url)
                if (s.optString("name") != "Silo") throw ApiError(0, "That address answered, but it isn't a Silo server.")
                Session.setServer(url)
                Nav.replace(Route.SignIn())
            } catch (e: Exception) {
                error = e.message
            } finally { busy = false }
        }
    }

    LaunchedEffect(Unit) { delay(60); try { fieldFocus.requestFocus() } catch (_: Exception) { } }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Silo", fontSize = 56.sp, fontWeight = FontWeight.Bold, color = Amber)
            Spacer(Modifier.height(12.dp))
            Text("Enter the address of your Silo server", fontSize = 22.sp)
            Text("For example 192.168.1.20 or http://nas.local:8096", color = Muted, fontSize = 16.sp)
            Spacer(Modifier.height(28.dp))
            TvTextField(text, { text = it }, "Server address", Modifier.focusRequester(fieldFocus), onDone = { connect() })
            Spacer(Modifier.height(20.dp))
            TvButton(if (busy) "Connecting…" else "Connect", primary = true) { if (!busy) connect() }
            if (error != null) {
                Spacer(Modifier.height(20.dp))
                Text(error ?: "", color = Color(0xFFFF8A80), textAlign = TextAlign.Center, modifier = Modifier.width(700.dp))
            }
        }
    }
}

// ---------- sign in with a code (or a password) ----------

fun qrBitmap(text: String, size: Int = 360): Bitmap {
    val m = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, mapOf(EncodeHintType.MARGIN to 1))
    val px = IntArray(size * size) { i -> if (m.get(i % size, i / size)) 0xFF000000.toInt() else 0xFFFFFFFF.toInt() }
    return Bitmap.createBitmap(px, size, size, Bitmap.Config.ARGB_8888)
}

@Composable
fun SignInScreen(route: Route.SignIn) {
    var code by remember { mutableStateOf<String?>(null) }
    var secret by remember { mutableStateOf("") }
    var interval by remember { mutableIntStateOf(3) }
    var generation by remember { mutableIntStateOf(0) }
    var message by remember { mutableStateOf(route.message) }
    var usePassword by remember { mutableStateOf(false) }
    var username by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()

    // Ask for a code, then poll until someone types it on their phone.
    LaunchedEffect(generation) {
        try {
            val r = Api.post("/api/devices/pair", JSONObject().put("device", DeviceInfo.name))
            code = r.optString("code")
            secret = r.optString("secret")
            interval = r.optInt("interval", 3).coerceAtLeast(2)
        } catch (e: Exception) {
            code = null
            usePassword = true
            message = "Sign in with your username and password. (${e.message})"
            return@LaunchedEffect
        }
        while (true) {
            delay(interval * 1000L)
            try {
                val p = Api.post("/api/devices/pair/poll", JSONObject().put("code", code).put("secret", secret))
                if (p.optString("status") == "linked") {
                    Session.setToken(p.optString("token"))
                    Nav.replace(Route.Startup(askProfile = true))
                    return@LaunchedEffect
                }
            } catch (e: ApiError) {
                if (e.status == 404) { generation++; return@LaunchedEffect }
            } catch (_: Exception) { }
        }
    }

    fun login() {
        message = "Signing in…"
        scope.launch {
            try {
                val r = Api.post("/api/login", JSONObject().put("username", username.trim()).put("password", password).put("device", DeviceInfo.name))
                Session.setToken(r.optString("token"))
                Nav.replace(Route.Startup(askProfile = true))
            } catch (e: Exception) { message = e.message }
        }
    }

    Row(Modifier.fillMaxSize().padding(64.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("Sign in to Silo", fontSize = 40.sp, fontWeight = FontWeight.Bold)
            Text("Server: ${Session.server}", color = Muted, fontSize = 16.sp)
            Spacer(Modifier.height(28.dp))
            if (!usePassword) {
                Text("On your phone or computer, open", fontSize = 20.sp)
                Text("${Session.server}/#/link", fontSize = 22.sp, color = Amber, fontWeight = FontWeight.SemiBold)
                Text("(or Account > Enter a TV code) and type this code:", fontSize = 20.sp)
                Spacer(Modifier.height(20.dp))
                Text(
                    code ?: "······", fontSize = 72.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace,
                    letterSpacing = 10.sp, color = Color.White,
                )
                Spacer(Modifier.height(8.dp))
                Text("Waiting for you to enter the code… It works for 10 minutes.", color = Muted, fontSize = 16.sp)
            } else {
                val first = remember { FocusRequester() }
                TvTextField(username, { username = it }, "Username", Modifier.focusRequester(first), keyboard = KeyboardType.Text)
                Spacer(Modifier.height(12.dp))
                TvTextField(password, { password = it }, "Password", password = true, onDone = { login() })
                Spacer(Modifier.height(16.dp))
                TvButton("Sign in", primary = true) { login() }
                LaunchedEffect(Unit) { delay(60); try { first.requestFocus() } catch (_: Exception) { } }
            }
            if (message != null) {
                Spacer(Modifier.height(16.dp))
                Text(message ?: "", color = Color(0xFFFFB4A8), fontSize = 16.sp)
            }
            Spacer(Modifier.height(32.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                if (usePassword) TvButton("Use a code instead") { usePassword = false; message = null; generation++ }
                else TvButton("Sign in with password", Modifier.remembered(route, "pw", true)) { usePassword = true }
                if (!usePassword) TvButton("Get a new code") { generation++ }
                TvButton("Change server") { Nav.replace(Route.Server()) }
            }
        }
        val c = code
        if (c != null && !usePassword) {
            val bmp = remember(c) { qrBitmap("${Session.server}/#/link?code=$c").asImageBitmap() }
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Image(bmp, contentDescription = "QR code", modifier = Modifier.size(300.dp).clip(RoundedCornerShape(12.dp)))
                Spacer(Modifier.height(10.dp))
                Text("Or scan with your phone", color = Muted, fontSize = 16.sp)
            }
        }
    }
}

// ---------- after sign-in: who is this? ----------

@Composable
fun StartupScreen(route: Route.Startup) {
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(attempt) {
        error = null
        try {
            val me = Api.me()
            AppData.loadLibraries()
            if (route.askProfile && me.profileCount > 1) Nav.replace(Route.Profiles()) else Nav.replace(Route.Home())
        } catch (e: ApiError) {
            if (e.status == 401) Nav.signOut("Please sign in again.") else error = e.message
        } catch (e: Exception) { error = e.message }
    }
    val err = error
    if (err == null) Loading("Connecting to ${Session.server}…")
    else ErrorBox(err, onRetry = { attempt++ }) { TvButton("Change server") { Nav.replace(Route.Server()) } }
}

@Composable
fun ProfileScreen(route: Route.Profiles) {
    var profiles by remember { mutableStateOf<List<Profile>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var pinFor by remember { mutableStateOf<Profile?>(null) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(Unit) {
        try { profiles = Api.profiles() } catch (e: Exception) { error = e.message }
    }

    fun choose(p: Profile, pin: String) {
        scope.launch {
            try {
                if (!p.current) {
                    val r = Api.post("/api/profiles/${p.id}/select", JSONObject().put("pin", pin))
                    Session.setToken(r.optString("token"))
                }
                Api.me()
                AppData.loadLibraries()
                pinFor = null
                Nav.replace(Route.Home())
            } catch (e: Exception) { error = e.message }
        }
    }

    val list = profiles
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Who's watching?", fontSize = 44.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(48.dp))
            if (list == null && error == null) Text("Loading…", color = Muted)
            if (list != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(36.dp)) {
                    list.forEachIndexed { i, p ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(170.dp)) {
                            Card(
                                onClick = { error = null; if (p.hasPin && !p.current) pinFor = p else choose(p, "") },
                                modifier = Modifier.size(150.dp).remembered(route, "p${p.id}", p.current || (i == 0 && list.none { it.current })),
                                shape = CardDefaults.shape(CircleShape),
                                scale = CardDefaults.scale(focusedScale = 1.1f),
                                border = CardDefaults.border(focusedBorder = androidx.tv.material3.Border(androidx.compose.foundation.BorderStroke(4.dp, Color.White), shape = CircleShape)),
                            ) { Avatar(p.name, p.avatar, profileColor(p.color, i), 150.dp) }
                            Spacer(Modifier.height(14.dp))
                            Text(p.name, fontSize = 20.sp, maxLines = 1)
                            val note = listOfNotNull(if (p.kid) "Kids" else null, if (p.hasPin && !p.current) "🔒 PIN" else null).joinToString("  ")
                            if (note.isNotEmpty()) Text(note, color = Muted, fontSize = 14.sp)
                        }
                    }
                }
            }
            if (error != null) {
                Spacer(Modifier.height(24.dp))
                Text(error ?: "", color = Color(0xFFFFB4A8), fontSize = 18.sp)
            }
            Spacer(Modifier.height(48.dp))
            TvButton("Sign out of this TV") {
                scope.launch {
                    try { Api.post("/api/logout") } catch (_: Exception) { }
                    Nav.signOut()
                }
            }
        }
        val p = pinFor
        if (p != null) PinPad(p, error, onCancel = { pinFor = null; error = null }) { pin -> choose(p, pin) }
    }
}

/** Four-digit PIN entry that works with the remote's arrows or its number keys. */
@Composable
fun PinPad(profile: Profile, error: String?, onCancel: () -> Unit, onDone: (String) -> Unit) {
    var pin by remember(profile.id) { mutableStateOf("") }
    val first = remember { FocusRequester() }
    androidx.activity.compose.BackHandler { onCancel() }
    fun type(d: String) {
        if (pin.length >= 4) return
        pin += d
        if (pin.length == 4) { val p = pin; pin = ""; onDone(p) }
    }
    LaunchedEffect(profile.id) { delay(60); try { first.requestFocus() } catch (_: Exception) { } }
    Box(
        Modifier.fillMaxSize().background(Color(0xE6000000)).onPreviewKeyEvent { e ->
            if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            val digit = when (e.key) {
                Key.Zero, Key.NumPad0 -> "0"; Key.One, Key.NumPad1 -> "1"; Key.Two, Key.NumPad2 -> "2"
                Key.Three, Key.NumPad3 -> "3"; Key.Four, Key.NumPad4 -> "4"; Key.Five, Key.NumPad5 -> "5"
                Key.Six, Key.NumPad6 -> "6"; Key.Seven, Key.NumPad7 -> "7"; Key.Eight, Key.NumPad8 -> "8"
                Key.Nine, Key.NumPad9 -> "9"; else -> null
            }
            if (digit != null) { type(digit); true } else false
        },
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text("Enter the PIN for ${profile.name}", fontSize = 28.sp, fontWeight = FontWeight.SemiBold)
            Spacer(Modifier.height(20.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                for (i in 0 until 4) {
                    Box(
                        Modifier.size(22.dp).clip(CircleShape)
                            .background(if (i < pin.length) Color.White else Color.Transparent)
                            .border(2.dp, Color.White, CircleShape),
                    )
                }
            }
            if (error != null) {
                Spacer(Modifier.height(12.dp))
                Text(error, color = Color(0xFFFFB4A8), fontSize = 16.sp)
            }
            Spacer(Modifier.height(24.dp))
            val rows = listOf(listOf("1", "2", "3"), listOf("4", "5", "6"), listOf("7", "8", "9"), listOf("⌫", "0", "Cancel"))
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                for (r in rows) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        for (k in r) {
                            val m = if (k == "1") Modifier.width(110.dp).focusRequester(first) else Modifier.width(110.dp)
                            TvButton(k, m) {
                                when (k) {
                                    "⌫" -> pin = pin.dropLast(1)
                                    "Cancel" -> onCancel()
                                    else -> type(k)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

