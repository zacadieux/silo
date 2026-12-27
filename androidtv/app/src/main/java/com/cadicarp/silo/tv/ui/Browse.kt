package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.BuildConfig
import com.cadicarp.silo.tv.Nav
import com.cadicarp.silo.tv.Screen
import com.cadicarp.silo.tv.data.ApiError
import com.cadicarp.silo.tv.data.Genre
import com.cadicarp.silo.tv.data.Me
import com.cadicarp.silo.tv.data.Prefs
import com.cadicarp.silo.tv.data.Tracks
import com.cadicarp.silo.tv.data.Updater
import com.cadicarp.silo.tv.data.WatchNext
import com.cadicarp.silo.tv.data.Item
import com.cadicarp.silo.tv.data.ItemsPage
import com.cadicarp.silo.tv.data.Library
import com.cadicarp.silo.tv.data.SearchResults
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private val SORTS = listOf("title" to "A–Z", "added" to "Recently added", "year" to "Newest", "rating" to "Top rated", "random" to "Shuffle")

private fun columns(shape: Shape) = when (shape) { Shape.Portrait -> 6; Shape.Square -> 5; Shape.Wide -> 3 }

@Composable
fun LibraryScreen(nav: Nav, library: Library, startGenre: String = "") {
    var sort by rememberSaveable { mutableStateOf(App.settings.sortOf(library.id)) }
    var unwatched by rememberSaveable { mutableStateOf(false) }
    var genre by rememberSaveable { mutableStateOf(startGenre) }
    var note by remember { mutableStateOf("") }
    var genres by remember { mutableStateOf<List<Genre>>(emptyList()) }
    val items = remember(sort, unwatched, genre) { mutableStateListOf<Item>() }
    var total by remember(sort, unwatched, genre) { mutableIntStateOf(-1) }
    var loading by remember(sort, unwatched, genre) { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val grid = rememberLazyGridState()
    val scope = rememberCoroutineScope()
    val shape = if (library.type == "music") Shape.Square else Shape.Portrait
    val firstItem = remember { FocusRequester() }
    var focusedOnce by rememberSaveable { mutableStateOf(false) }

    fun loadMore() {
        if (loading || (total >= 0 && items.size >= total)) return
        loading = true
        scope.launch {
            try {
                var q = "/api/libraries/${library.id}/items?limit=60&offset=${items.size}&sort=$sort"
                if (unwatched) q += "&watched=unwatched"
                if (genre.isNotEmpty()) q += "&genre=" + java.net.URLEncoder.encode(genre, "UTF-8")
                val page: ItemsPage = App.api.get(q)
                total = page.total
                items.addAll(page.items)
                error = null
            } catch (e: ApiError) {
                error = e.message
            } finally {
                loading = false
            }
        }
    }
    LaunchedEffect(sort, unwatched, genre) { note = ""; loadMore() }

    /** Opens something not watched yet, picked at random (within the chosen genre). */
    fun surprise() {
        scope.launch {
            try {
                var q = "/api/libraries/${library.id}/items?limit=1&sort=random&watched=unwatched"
                if (genre.isNotEmpty()) q += "&genre=" + java.net.URLEncoder.encode(genre, "UTF-8")
                val found = App.api.get<ItemsPage>(q).items.firstOrNull()
                if (found != null) nav.go(Screen.Details(found.id)) else note = "You’ve watched everything here"
            } catch (e: ApiError) {
                note = e.message ?: ""
            }
        }
    }
    LaunchedEffect(library.id) { runCatching { genres = App.api.get<List<Genre>>("/api/libraries/${library.id}/genres") } }

    Column(Modifier.fillMaxSize()) {
        NavBar(nav, LibraryCache.libraries, "lib${library.id}")
        Row(Modifier.padding(horizontal = 48.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            Title(library.name, 32.sp)
            Text(if (total > 0) "%,d".format(total) else "", color = Muted, fontSize = 14.sp, modifier = Modifier.padding(end = 6.dp))
            PickerButton("Sort", SORTS.map { (k, l) -> Option(k, l) }, sort, { sort = it.value; App.settings.saveSort(library.id, it.value) })
            if (library.type != "music") SiloButton(if (unwatched) "Unwatched only" else "All", { unwatched = !unwatched }, primary = unwatched)
            if (genres.isNotEmpty()) PickerButton("Genre", listOf(Option("", "All")) + genres.map { Option(it.name, "${it.name} (${it.count})") }, genre, { genre = it.value }, primary = genre.isNotEmpty())
            if (library.type != "music") SiloButton("Surprise me", ::surprise)
            if (note.isNotEmpty()) Text(note, color = Muted, fontSize = 13.sp)
        }
        Spacer(Modifier.height(4.dp))
        if (items.isEmpty()) {
            Message(error ?: if (total == 0) "Nothing here yet." else "Loading…")
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(columns(shape)),
                state = grid,
                contentPadding = PaddingValues(start = 48.dp, end = 48.dp, top = 12.dp, bottom = 40.dp), // room for the focused card to grow
                horizontalArrangement = Arrangement.spacedBy(18.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                itemsIndexed(items, key = { _, it -> it.id }) { i, item ->
                    if (i >= items.size - 14) LaunchedEffect(items.size) { loadMore() }
                    PosterCard(item, shape, onClick = { open(nav, item) }, modifier = if (i == 0) Modifier.focusRequester(firstItem) else Modifier, fill = true)
                    if (i == 0) LaunchedEffect(Unit) { if (!focusedOnce) { focusedOnce = true; runCatching { firstItem.requestFocus() } } }
                }
            }
        }
    }
}

@Composable
fun SearchScreen(nav: Nav) {
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Item>>(emptyList()) }
    var status by remember { mutableStateOf("") }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }

    LaunchedEffect(query) {
        val q = query.trim()
        if (q.length < 2) { results = emptyList(); status = ""; return@LaunchedEffect }
        delay(350)
        try {
            results = App.api.get<SearchResults>("/api/search?q=${java.net.URLEncoder.encode(q, "UTF-8")}").results
            status = if (results.isEmpty()) "Nothing matches “$q”." else ""
        } catch (e: ApiError) {
            status = e.message ?: ""
        }
    }

    Column(Modifier.fillMaxSize()) {
        NavBar(nav, LibraryCache.libraries, "search")
        Field(query, { query = it }, "Search movies, shows, music", Modifier.padding(horizontal = 48.dp).width(520.dp).focusRequester(focus), imeAction = ImeAction.Search)
        Spacer(Modifier.height(20.dp))
        if (results.isEmpty()) {
            Text(status, color = Muted, fontSize = 16.sp, modifier = Modifier.padding(horizontal = 48.dp))
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(6),
                contentPadding = PaddingValues(start = 48.dp, end = 48.dp, bottom = 40.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                itemsIndexed(results, key = { _, it -> it.id }) { _, item ->
                    PosterCard(item, if (shapeFor(item) == Shape.Wide) Shape.Portrait else shapeFor(item), onClick = { open(nav, item) }, fill = true)
                }
            }
        }
    }
}

@Composable
fun SettingsScreen(nav: Nav) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var directPlay by remember { mutableStateOf(App.settings.directPlay) }
    var note by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    val me = App.me
    val first = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { first.requestFocus() } }

    Column(Modifier.fillMaxSize()) {
        NavBar(nav, LibraryCache.libraries, "settings")
        // The drawing has the empty top right to itself, and scrolls along with the page.
        Box(Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState())) {
            SeasonScene(Modifier.align(Alignment.TopEnd), fadeOut = true)
            Column(Modifier.padding(horizontal = 48.dp)) {
                Title("Settings", 32.sp)
                Spacer(Modifier.height(18.dp))
                Line("Server", App.settings.server)
                Line("Signed in as", me?.let { (it.displayName ?: it.username) + if (it.isAdmin) " (admin)" else "" } ?: "")
                Line("App", "Silo for Google TV ${BuildConfig.VERSION_NAME}")
                Spacer(Modifier.height(10.dp))
                UpdateSection(first)
                Spacer(Modifier.height(20.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    SiloButton(if (directPlay) "Direct play: On" else "Direct play: Off", {
                        directPlay = !directPlay
                        App.settings.directPlay = directPlay
                    })
                    if ((me?.profileCount ?: 0) > 1) SiloButton("Switch profile", { nav.go(Screen.Profiles) })
                    SiloButton("Sign out of this TV", {
                        scope.launch {
                            runCatching { App.api.send("POST", "/api/logout") }
                            WatchNext.clear(context.applicationContext)
                            App.settings.token = ""
                            App.me = null
                            nav.reset(Screen.SignIn)
                        }
                    })
                    SiloButton("Change server", { nav.go(Screen.Server) })
                }
                me?.theme?.takeIf { it.choices.isNotEmpty() }?.let { theme ->
                    Spacer(Modifier.height(12.dp))
                    fun save(what: String, value: Any) {
                        scope.launch {
                            try {
                                App.api.send("PUT", "/api/me/prefs", mapOf(what to value))
                                App.loadMe()
                                note = ""
                            } catch (e: ApiError) {
                                note = e.message ?: "Couldn't save"
                            }
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        PickerButton("Theme", theme.choices.map { Option(it.id, it.label) }, theme.choice, { pick -> save("theme", pick.value) })
                        val moving = me.prefs.animations
                        SiloButton(if (moving) "Home animation: On" else "Home animation: Off", { save("animations", !moving) })
                    }
                }
                Spacer(Modifier.height(22.dp))
                Title("Playback", 21.sp)
                Spacer(Modifier.height(10.dp))
                LanguageSettings(onError = { note = it })
                Spacer(Modifier.height(16.dp))
                Text(
                    "Direct play sends files the TV can decode as they are. Turn it off to always use the server's adaptive stream, which can help on weak Wi-Fi.",
                    color = Muted, fontSize = 14.sp, modifier = Modifier.width(620.dp),
                )
                if (note.isNotEmpty()) Text(note, color = Color(0xFFEF6A5B))
                Spacer(Modifier.height(32.dp))
            }
        }
    }
}

/** Looks for a newer version of this app, and installs it. */
@Composable
private fun UpdateSection(focus: FocusRequester) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val r = Updater.available
    if (r != null) {
        Text("Version ${r.versionName} is ready", color = Accent, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        if (r.notes.isNotBlank()) Text(r.notes.trim(), color = TextColor.copy(alpha = 0.88f), fontSize = 14.sp, modifier = Modifier.padding(top = 4.dp).width(620.dp))
        Spacer(Modifier.height(10.dp))
    }
    val label = when (Updater.phase) {
        Updater.Phase.Checking -> "Checking…"
        Updater.Phase.Downloading -> "Downloading ${(Updater.progress * 100).toInt()}%"
        Updater.Phase.Installing -> "Installing…"
        Updater.Phase.Idle -> if (r != null) "Update now" else "Check for updates"
    }
    SiloButton(label, { if (r != null) Updater.install(context) else Updater.check(asked = true) }, Modifier.focusRequester(focus), primary = r != null)
    val hint = when {
        Updater.message.isNotEmpty() -> Updater.message
        Updater.phase == Updater.Phase.Installing -> "If the TV asks, choose Update. Silo closes when it's done: open it again from the home screen."
        else -> ""
    }
    if (hint.isNotEmpty()) Text(hint, color = Muted, fontSize = 14.sp, modifier = Modifier.padding(top = 8.dp).width(620.dp))
}

@Composable
private fun Line(label: String, value: String) {
    Row(Modifier.padding(vertical = 4.dp)) {
        Text(label, color = Muted, fontSize = 16.sp, modifier = Modifier.width(180.dp))
        Text(value, color = TextColor, fontSize = 16.sp)
    }
}

private val SUBTITLE_MODES = listOf(
    Option("auto", "When the audio is in another language"),
    Option("always", "Always"),
    Option("forced", "Only forced (signs, foreign dialogue)"),
    Option("off", "Never"),
)

/** The profile's audio and subtitle choices, the same settings as Account › Playback on the web. */
@Composable
private fun LanguageSettings(onError: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    val prefs = App.me?.prefs ?: Prefs()
    val langs = Tracks.LANGUAGES.map { Option(it[0], it[1]) }
    fun save(p: Prefs) {
        scope.launch {
            try {
                val saved: Prefs = App.api.put("/api/me/prefs", mapOf("audioLanguage" to (p.audioLanguage ?: ""), "subtitleLanguage" to (p.subtitleLanguage ?: ""), "subtitleMode" to (p.subtitleMode ?: "auto"), "autoplayNext" to p.autoplayNext))
                App.me = (App.me ?: Me()).copy(prefs = saved)
                onError("")
            } catch (e: ApiError) {
                onError(e.message ?: "Couldn't save")
            }
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        PickerButton("Audio", listOf(Option("", "File’s default")) + langs, Tracks.langKey(prefs.audioLanguage), { save(prefs.copy(audioLanguage = it.value)) })
        PickerButton("Subtitles", SUBTITLE_MODES, prefs.subtitleMode?.takeIf { it.isNotEmpty() } ?: "auto", { save(prefs.copy(subtitleMode = it.value)) })
        PickerButton("Subtitle language", listOf(Option("", if (prefs.audioLanguage.isNullOrEmpty() && !prefs.homeLanguage.isNullOrEmpty()) "Household (${Tracks.langName(prefs.homeLanguage)})" else "Same as audio")) + langs, Tracks.langKey(prefs.subtitleLanguage), { save(prefs.copy(subtitleLanguage = it.value)) })
    }
    Spacer(Modifier.height(12.dp))
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        SiloButton(if (prefs.autoplayNext) "Play next episode automatically: On" else "Play next episode automatically: Off", { save(prefs.copy(autoplayNext = !prefs.autoplayNext)) })
    }
}
