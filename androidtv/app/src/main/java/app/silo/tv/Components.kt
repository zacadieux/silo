@file:OptIn(ExperimentalTvMaterial3Api::class)

package app.silo.tv

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Text
import coil.compose.AsyncImage
import kotlinx.coroutines.delay

/**
 * Gives an element focus when the screen opens (if it is the default) or when coming back to the screen
 * (if it was the last thing focused), and records it as focused.
 */
@Composable
fun Modifier.remembered(route: Route, key: String, isDefault: Boolean = false): Modifier {
    val fr = remember { FocusRequester() }
    val want = route.focusKey == key || (route.focusKey == null && isDefault)
    LaunchedEffect(want) {
        if (want) {
            delay(40)
            try { fr.requestFocus() } catch (_: Exception) { }
        }
    }
    return this.focusRequester(fr).onFocusChanged { if (it.isFocused) route.focusKey = key }
}

private val cardShape = RoundedCornerShape(8.dp)

@Composable
fun PosterCard(
    route: Route, item: Item, key: String, wide: Boolean = false, isDefault: Boolean = false,
    width: Dp? = null, onFocused: ((Item) -> Unit)? = null, onClick: () -> Unit,
) {
    val square = item.type == "album" || item.type == "artist" || item.type == "track"
    val w: Dp = width ?: when { wide -> 300.dp; square -> 170.dp; else -> 150.dp }
    Column(Modifier.width(w)) {
        Card(
            onClick = onClick,
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(if (wide) 16f / 9f else if (square) 1f else 2f / 3f)
                .remembered(route, key, isDefault)
                .onFocusChanged { if (it.isFocused) onFocused?.invoke(item) },
            shape = CardDefaults.shape(shape = cardShape),
            border = CardDefaults.border(focusedBorder = Border(BorderStroke(3.dp, Amber), shape = cardShape)),
            scale = CardDefaults.scale(focusedScale = 1.06f),
        ) {
            Box(Modifier.fillMaxSize().background(Panel)) {
                Text(
                    item.title, Modifier.align(Alignment.Center).padding(8.dp),
                    color = Muted, fontSize = 13.sp, textAlign = TextAlign.Center, maxLines = 3,
                )
                AsyncImage(
                    model = if (wide) item.backdrop(480) else item.poster(if (square) 300 else 300),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
                if (item.progress > 0f && !item.played) {
                    Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(5.dp).background(Color(0x99000000))) {
                        Box(Modifier.fillMaxWidth(item.progress).height(5.dp).background(Amber))
                    }
                }
                if (item.played) Badge("✓", Modifier.align(Alignment.TopEnd))
                else if ((item.unplayed ?: 0) > 0 && item.type == "series") Badge("${item.unplayed}", Modifier.align(Alignment.TopEnd))
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(item.title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 15.sp, fontWeight = FontWeight.Medium)
        val sub = item.subtitle()
        if (sub.isNotEmpty()) Text(sub, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 13.sp, color = Muted)
    }
}

@Composable
fun Badge(text: String, modifier: Modifier = Modifier) {
    Box(
        modifier.padding(6.dp).clip(RoundedCornerShape(10.dp)).background(Amber).padding(horizontal = 7.dp, vertical = 2.dp),
    ) { Text(text, color = Color(0xFF1B1D22), fontSize = 12.sp, fontWeight = FontWeight.Bold) }
}

@Composable
fun ItemRow(
    route: Route, title: String, items: List<Item>, rowKey: String, wide: Boolean = false, isDefaultRow: Boolean = false,
    cardWidth: Dp? = null, onFocused: ((Item) -> Unit)? = null,
) {
    Column(Modifier.fillMaxWidth()) {
        Text(title, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 48.dp, bottom = 10.dp))
        LazyRow(
            state = route.list("row:$rowKey"),
            contentPadding = PaddingValues(horizontal = 48.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            itemsIndexed(items, key = { _, it -> it.id }) { i, it ->
                PosterCard(route, it, "$rowKey:${it.id}", wide = wide, isDefault = isDefaultRow && i == 0, width = cardWidth, onFocused = onFocused) { Nav.open(it) }
            }
        }
    }
}

@Composable
fun Loading(text: String = "Loading…") {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text(text, color = Muted, fontSize = 18.sp) }
}

@Composable
fun ErrorBox(message: String, onRetry: (() -> Unit)? = null, extra: (@Composable RowScope.() -> Unit)? = null) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.width(700.dp)) {
            Text(message, textAlign = TextAlign.Center, fontSize = 18.sp)
            Spacer(Modifier.height(24.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                if (onRetry != null) {
                    val fr = remember { FocusRequester() }
                    Button(onClick = onRetry, modifier = Modifier.focusRequester(fr)) { Text("Try again") }
                    LaunchedEffect(Unit) { delay(40); try { fr.requestFocus() } catch (_: Exception) { } }
                }
                extra?.invoke(this)
            }
        }
    }
}

private val avatarColors = listOf(0xFF4F8DF5, 0xFFE0598B, 0xFF34B27B, 0xFFF2A93B, 0xFF9B6CF0, 0xFF22B8CF, 0xFFEF6B4A, 0xFF8A94A6)

fun profileColor(hex: String?, i: Int): Color {
    if (hex != null && hex.length == 7 && hex.startsWith("#")) {
        try { return Color(android.graphics.Color.parseColor(hex)) } catch (_: Exception) { }
    }
    return Color(avatarColors[Math.floorMod(i, avatarColors.size)])
}

@Composable
fun Avatar(name: String, emoji: String?, color: Color, size: Dp) {
    Box(Modifier.size(size).clip(CircleShape).background(color), contentAlignment = Alignment.Center) {
        Text(
            emoji ?: name.take(1).uppercase(),
            fontSize = (size.value * 0.45f).sp, color = Color.White, fontWeight = FontWeight.Bold,
        )
    }
}

/** A plain text button that is easy to see when focused. */
@Composable
fun TvButton(text: String, modifier: Modifier = Modifier, primary: Boolean = false, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        modifier = modifier,
        colors = if (primary) ButtonDefaults.colors(
            containerColor = Amber, contentColor = Color(0xFF1B1D22),
            focusedContainerColor = Color.White, focusedContentColor = Color(0xFF1B1D22),
        ) else ButtonDefaults.colors(),
    ) { Text(text, fontSize = 16.sp) }
}

/** Bar across the top of the browsing screens. */
@Composable
fun TopBar(route: Route, current: String) {
    val libs = AppData.libraries
    LazyRow(
        state = route.list("topbar"),
        contentPadding = PaddingValues(horizontal = 48.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        item {
            Text("Silo", fontSize = 26.sp, fontWeight = FontWeight.Bold, color = Amber, modifier = Modifier.padding(end = 24.dp))
        }
        item { NavChip(route, "Home", current == "home") { if (current != "home") Nav.replace(Route.Home()) } }
        item { NavChip(route, "Search", current == "search") { if (current != "search") Nav.push(Route.Search()) } }
        for (l in libs) {
            item(key = "lib${l.id}") {
                NavChip(route, l.name, current == "lib${l.id}") { if (current != "lib${l.id}") Nav.push(Route.LibraryView(l)) }
            }
        }
        if (Music.hasQueue) item { NavChip(route, "♪ Now playing", false) { Nav.push(Route.NowPlaying()) } }
        item { NavChip(route, "Settings", current == "settings") { if (current != "settings") Nav.push(Route.SettingsView()) } }
    }
}

@Composable
private fun NavChip(route: Route, text: String, selected: Boolean, onClick: () -> Unit) {
    Button(
        onClick = onClick,
        modifier = Modifier.remembered(route, "nav:$text"),
        contentPadding = PaddingValues(horizontal = 18.dp, vertical = 8.dp),
        colors = ButtonDefaults.colors(
            containerColor = if (selected) Color(0xFF2E3138) else Color.Transparent,
            contentColor = if (selected) Color.White else Color(0xFFC8CCD2),
        ),
    ) { Text(text, fontSize = 16.sp) }
}

/** Data a few screens share, loaded once per profile. */
object AppData {
    var libraries by mutableStateOf<List<Library>>(emptyList())

    suspend fun loadLibraries() {
        libraries = try { Api.libraries() } catch (_: Exception) { libraries }
    }
}

@Composable
fun ScreenTitle(text: String, modifier: Modifier = Modifier) {
    Text(text, fontSize = 30.sp, fontWeight = FontWeight.Bold, modifier = modifier)
}

