@file:OptIn(ExperimentalTvMaterial3Api::class)

package app.silo.tv

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.Text
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Faded artwork behind a screen. */
@Composable
fun Backdrop(item: Item?) {
    if (item == null) return
    Box(Modifier.fillMaxSize()) {
        AsyncImage(
            model = item.backdrop(1280), contentDescription = null, contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(), alpha = 0.35f,
        )
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0x66121316), Bg), startY = 200f)))
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(listOf(Bg, Color.Transparent), endX = 1400f)))
    }
}

// ---------- Home ----------

@Composable
fun HomeScreen(route: Route.Home) {
    var data by remember { mutableStateOf<HomeData?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var focused by remember { mutableStateOf<Item?>(null) }

    LaunchedEffect(attempt) {
        error = null
        try {
            if (AppData.libraries.isEmpty()) AppData.loadLibraries()
            data = Api.home()
        } catch (e: ApiError) {
            if (e.status == 401) Nav.signOut("Please sign in again.") else error = e.message
        } catch (e: Exception) { error = e.message }
    }

    val d = data
    if (d == null) {
        if (error != null) ErrorBox(error ?: "", onRetry = { attempt++ }) { TvButton("Settings") { Nav.push(Route.SettingsView()) } }
        else Loading()
        return
    }
    Box(Modifier.fillMaxSize()) {
        Backdrop(focused ?: d.spotlight.firstOrNull())
        LazyColumn(state = route.list("home"), contentPadding = PaddingValues(bottom = 48.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
            item { TopBar(route, "home") }
            val hero = focused ?: d.spotlight.firstOrNull()
            if (hero != null) {
                item {
                    Column(Modifier.padding(horizontal = 48.dp).height(150.dp).width(900.dp)) {
                        Text(hero.seriesTitle ?: hero.title, fontSize = 40.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        val meta = listOfNotNull(
                            if (hero.type == "episode") "${hero.epCode()}  ${hero.title}" else null,
                            hero.year?.toString(), hero.contentRating, if (hero.duration > 0) fmtLength(hero.duration) else null,
                        ).joinToString("  ·  ")
                        Text(meta, color = Color(0xFFD0D3D8), fontSize = 16.sp)
                        Spacer(Modifier.height(8.dp))
                        Text(hero.overview ?: "", color = Color(0xFFC8CCD2), fontSize = 16.sp, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            if (d.spotlight.isNotEmpty()) {
                item { ItemRow(route, "Spotlight", d.spotlight, "spot", wide = true, isDefaultRow = d.rows.none { it.wide }, cardWidth = 340.dp, onFocused = { focused = it }) }
            }
            d.rows.forEachIndexed { i, r ->
                item(key = "row$i${r.title}") {
                    ItemRow(route, r.title, r.items, "r$i", wide = r.wide, isDefaultRow = i == 0 && r.wide, onFocused = { focused = it })
                }
            }
            if (d.rows.isEmpty() && d.spotlight.isEmpty()) {
                item { Text("Nothing here yet. Add a library on the server's Dashboard.", color = Muted, modifier = Modifier.padding(48.dp)) }
            }
        }
    }
}

// ---------- one library ----------

private class Sort(val key: String, val label: String)
private val SORTS = listOf(Sort("title", "A-Z"), Sort("added", "Recently added"), Sort("year", "Newest"), Sort("rating", "Top rated"), Sort("random", "Random"))

@Composable
fun LibraryScreen(route: Route.LibraryView) {
    val lib = route.library
    val types = when (lib.type) {
        "music" -> listOf("artist" to "Artists", "album" to "Albums")
        "tv" -> listOf("series" to "Shows")
        else -> listOf("movie" to "Movies")
    }
    var type by remember { mutableStateOf(types.first().first) }
    var sort by remember { mutableStateOf("title") }
    val items = remember { mutableStateListOf<Item>() }
    var total by remember { mutableIntStateOf(-1) }
    var loading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val grid = route.grid("grid:$type:$sort")

    suspend fun loadMore() {
        if (loading || (total >= 0 && items.size >= total)) return
        loading = true
        try {
            val (t, list) = Api.libraryItems(lib.id, type, sort, items.size, 120)
            total = t
            items.addAll(list)
        } catch (e: Exception) { error = e.message } finally { loading = false }
    }

    LaunchedEffect(type, sort) {
        items.clear()
        total = -1
        error = null
        loadMore()
    }
    // Endless scrolling: fetch the next page when the last rows come into view.
    LaunchedEffect(grid, type, sort) {
        snapshotFlow { grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 }.collect { last ->
            if (last >= items.size - 24) loadMore()
        }
    }

    Column(Modifier.fillMaxSize()) {
        TopBar(route, "lib${lib.id}")
        Row(Modifier.padding(horizontal = 48.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            ScreenTitle(lib.name, Modifier.padding(end = 20.dp))
            if (types.size > 1) for ((k, label) in types) {
                TvButton(if (k == type) "• $label" else label, Modifier.remembered(route, "type:$k")) { type = k }
            }
            Spacer(Modifier.width(20.dp))
            for (s in SORTS) TvButton(if (s.key == sort) "• ${s.label}" else s.label, Modifier.remembered(route, "sort:${s.key}")) { sort = s.key }
            if (total >= 0) Text("$total", color = Muted, modifier = Modifier.padding(start = 12.dp))
        }
        Spacer(Modifier.height(12.dp))
        if (error != null && items.isEmpty()) {
            ErrorBox(error ?: "")
        } else if (total == 0) {
            Text("Nothing in this library yet.", color = Muted, modifier = Modifier.padding(48.dp))
        } else {
            val square = type == "artist" || type == "album"
            LazyVerticalGrid(
                state = grid,
                columns = GridCells.Adaptive(if (square) 180.dp else 160.dp),
                contentPadding = PaddingValues(start = 48.dp, end = 48.dp, top = 12.dp, bottom = 48.dp),
                horizontalArrangement = Arrangement.spacedBy(20.dp),
                verticalArrangement = Arrangement.spacedBy(24.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                itemsIndexed(items, key = { _, it -> it.id }) { i, it ->
                    PosterCard(route, it, "g:${it.id}", isDefault = i == 0, width = if (square) 170.dp else 150.dp) { Nav.open(it) }
                }
            }
        }
    }
}

// ---------- search ----------

@Composable
fun SearchScreen(route: Route.Search) {
    var q by remember { mutableStateOf(route.query) }
    var results by remember { mutableStateOf<List<Item>>(emptyList()) }
    var searched by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(q) {
        route.query = q
        if (q.isBlank()) { results = emptyList(); searched = false; return@LaunchedEffect }
        delay(350)
        try { results = Api.search(q.trim()); searched = true; error = null } catch (e: Exception) { error = e.message }
    }

    Column(Modifier.fillMaxSize()) {
        TopBar(route, "search")
        Row(Modifier.padding(horizontal = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            TvTextField(q, { q = it }, "Search movies, shows, music", Modifier.remembered(route, "q", true), keyboard = androidx.compose.ui.text.input.KeyboardType.Text)
        }
        if (error != null) Text(error ?: "", color = Color(0xFFFFB4A8), modifier = Modifier.padding(48.dp))
        if (searched && results.isEmpty()) Text("No results for “$q”", color = Muted, modifier = Modifier.padding(48.dp))
        val groups = listOf(
            "Movies & shows" to results.filter { it.type == "movie" || it.type == "series" },
            "Episodes" to results.filter { it.type == "episode" },
            "Artists & albums" to results.filter { it.type == "artist" || it.type == "album" },
            "Songs" to results.filter { it.type == "track" },
        ).filter { it.second.isNotEmpty() }
        LazyColumn(contentPadding = PaddingValues(top = 20.dp, bottom = 48.dp), verticalArrangement = Arrangement.spacedBy(24.dp)) {
            groups.forEachIndexed { i, (title, list) ->
                item(key = title) { ItemRow(route, title, list, "s$i", wide = title == "Episodes") }
            }
        }
    }
}

// ---------- settings ----------

@Composable
fun SettingsScreen(route: Route.SettingsView) {
    val me = Session.me
    var confirmSignOut by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        TopBar(route, "settings")
        Column(Modifier.padding(horizontal = 48.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            ScreenTitle("Settings")
            Text("Signed in as ${me?.displayName ?: "?"}${if (me?.kid == true) " (Kids)" else ""}", fontSize = 18.sp)
            Text("Server: ${Session.server}", color = Muted)
            Text("This TV: ${DeviceInfo.name}", color = Muted)
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                if ((me?.profileCount ?: 1) > 1) TvButton("Switch profile", Modifier.remembered(route, "switch", true), primary = true) { Nav.replace(Route.Profiles()) }
                TvButton("Sign out", Modifier.remembered(route, "signout", (me?.profileCount ?: 1) <= 1)) { confirmSignOut = true }
                TvButton("Change server") { Nav.replace(Route.Server()) }
            }
            if (confirmSignOut) {
                Text("Sign out of this TV? You'll need a new code to sign in again.", fontSize = 18.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    val scope = androidx.compose.runtime.rememberCoroutineScope()
                    TvButton("Sign out", Modifier.remembered(route, "really", true), primary = true) {
                        scope.launchCatching { Api.post("/api/logout") }.invokeOnCompletion { Nav.signOut() }
                    }
                    TvButton("Cancel") { confirmSignOut = false }
                }
            }
            Spacer(Modifier.height(16.dp))
            Text("Audio and subtitle languages follow your profile's choices in Silo's Account page.", color = Muted, fontSize = 15.sp)
            Text("Silo for Android TV ${BuildConfig.VERSION_NAME}", color = Muted, fontSize = 14.sp)
            Text("Plays directly: ${DeviceInfo.caps.replace("&", "  ")}", color = Color(0xFF6E747E), fontSize = 12.sp)
        }
    }
}

fun kotlinx.coroutines.CoroutineScope.launchCatching(block: suspend () -> Unit): kotlinx.coroutines.Job =
    launch { try { block() } catch (_: Exception) { } }

