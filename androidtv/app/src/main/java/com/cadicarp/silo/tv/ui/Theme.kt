package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.data.Settings
import com.cadicarp.silo.tv.data.Theme
import com.cadicarp.silo.tv.data.ThemeColors

// The colors of the app. They come from the server with the season (src/theme.js) and change on every screen at once.
// Until then, and with an older server, they are Silo's own.
private var theme by mutableStateOf(Theme())
var Accent by mutableStateOf(Color(0xFFF2A93B)); private set
var Bg by mutableStateOf(Color(0xFF121316)); private set
var Panel by mutableStateOf(Color(0xFF1B1D22)); private set
var Muted by mutableStateOf(Color(0xFF9A9CA3)); private set

private fun parse(hex: String, otherwise: Color): Color =
    runCatching { Color(android.graphics.Color.parseColor(hex)) }.getOrDefault(otherwise)

private fun show(t: Theme) {
    val c: ThemeColors = t.colors
    theme = t
    Accent = parse(c.accent, Accent)
    Bg = parse(c.bg, Bg)
    Panel = parse(c.bg2, Panel)
    Muted = parse(c.muted, Muted)
}

fun useTheme(t: Theme, settings: Settings) {
    if (t.name.isEmpty()) return
    show(t)
    settings.theme = App.api.json.encodeToString(Theme.serializer(), t.copy(choices = emptyList()))
}

/** The colors of last time, before the server has answered. */
fun restoreTheme(settings: Settings) {
    if (settings.theme.isEmpty()) return
    runCatching { show(kotlinx.serialization.json.Json { ignoreUnknownKeys = true }.decodeFromString(Theme.serializer(), settings.theme)) }
}

private fun drawing(name: String) = "${App.settings.server}/themes/$name.png"

/** The silo in this season's clothes, beside the name. */
@Composable
fun SeasonMark() {
    if (theme.art) AsyncImage(drawing("${theme.name}-mark"), contentDescription = null, modifier = Modifier.offset(x = 4.dp).size(36.dp))
}

/** The silo in its field, for the bottom right corner of quiet pages. */
@Composable
fun SeasonScene(modifier: Modifier = Modifier) {
    if (theme.art) AsyncImage(drawing(theme.name), contentDescription = null, modifier = modifier.width(348.dp).height(213.dp))
}
