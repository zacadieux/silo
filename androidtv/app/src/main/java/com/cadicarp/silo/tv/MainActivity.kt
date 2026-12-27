package com.cadicarp.silo.tv

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.SnapshotStateList
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import com.cadicarp.silo.tv.data.ApiError
import com.cadicarp.silo.tv.data.Item
import com.cadicarp.silo.tv.data.Library
import com.cadicarp.silo.tv.ui.Bg
import com.cadicarp.silo.tv.ui.DetailsScreen
import com.cadicarp.silo.tv.ui.HomeScreen
import com.cadicarp.silo.tv.ui.LibraryScreen
import com.cadicarp.silo.tv.ui.Message
import com.cadicarp.silo.tv.ui.ProfilesScreen
import com.cadicarp.silo.tv.ui.SearchScreen
import com.cadicarp.silo.tv.ui.ServerScreen
import com.cadicarp.silo.tv.ui.SettingsScreen
import com.cadicarp.silo.tv.ui.SignInScreen
import com.cadicarp.silo.tv.ui.SiloTheme
import kotlinx.coroutines.delay

sealed interface Screen {
    data object Server : Screen
    data object SignIn : Screen
    data object Start : Screen
    data object Profiles : Screen
    data object Home : Screen
    data object Search : Screen
    data object Settings : Screen
    data class LibraryView(val library: Library, val genre: String = "") : Screen
    data class Details(val id: Long) : Screen
}

/** A simple back stack. Each entry keeps its scroll positions while it is covered by another screen. */
class Nav(initial: Screen) {
    private var nextKey = 0
    val stack: SnapshotStateList<Pair<Int, Screen>> = mutableStateListOf(nextKey++ to initial)
    val current get() = stack.last()
    fun go(s: Screen) { stack.add(nextKey++ to s) }
    fun back(): Boolean = if (stack.size > 1) { stack.removeAt(stack.lastIndex); true } else false
    fun reset(s: Screen) { stack.clear(); stack.add(nextKey++ to s) }
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { SiloTheme { Root() } }
    }

    override fun onStart() {
        super.onStart()
        App.refreshMe()
    }
}

/** Opens the player. `queue` plays several tracks in a row (an album). */
fun play(context: Context, item: Item, fromStart: Boolean = false, queue: List<Item> = emptyList()) {
    val intent = Intent(context, PlayerActivity::class.java)
        .putExtra(PlayerActivity.EXTRA_ID, item.id)
        .putExtra(PlayerActivity.EXTRA_FROM_START, fromStart)
    if (queue.isNotEmpty()) intent.putExtra(PlayerActivity.EXTRA_QUEUE, queue.map { it.id }.toLongArray())
    context.startActivity(intent)
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun Root() {
    val first = when {
        App.settings.server.isEmpty() -> Screen.Server
        App.settings.token.isEmpty() -> Screen.SignIn
        else -> Screen.Start
    }
    val nav = remember { Nav(first) }
    LaunchedEffect(Unit) { while (true) { delay(10 * 60_000L); App.refreshMe() } }
    val holder = rememberSaveableStateHolder()
    var seenSignOuts by remember { mutableIntStateOf(App.signedOutCount) }

    // The session ended (signed out on the web, or it expired): back to sign-in.
    LaunchedEffect(App.signedOutCount) {
        if (App.signedOutCount != seenSignOuts) {
            seenSignOuts = App.signedOutCount
            nav.reset(Screen.SignIn)
        }
    }

    val (key, screen) = nav.current
    BackHandler(enabled = nav.stack.size > 1) { nav.back() }

    // Screen names for UI tests (uiautomator sees them as resource ids).
    val tag = when (screen) {
        is Screen.LibraryView -> "library"
        is Screen.Details -> "details"
        else -> screen.toString().lowercase()
    }
    Box(Modifier.fillMaxSize().background(Bg).semantics { testTagsAsResourceId = true }.testTag("screen-$tag")) {
        holder.SaveableStateProvider(key) {
            when (screen) {
                Screen.Server -> ServerScreen(onConnected = { nav.reset(if (App.settings.token.isEmpty()) Screen.SignIn else Screen.Start) })
                Screen.SignIn -> SignInScreen(onSignedIn = { nav.reset(Screen.Start) }, onChangeServer = { nav.go(Screen.Server) })
                Screen.Start -> StartScreen(nav)
                Screen.Profiles -> ProfilesScreen(onChosen = { nav.reset(Screen.Start) })
                Screen.Home -> HomeScreen(nav)
                Screen.Search -> SearchScreen(nav)
                Screen.Settings -> SettingsScreen(nav)
                is Screen.LibraryView -> LibraryScreen(nav, screen.library, screen.genre)
                is Screen.Details -> DetailsScreen(nav, screen.id)
            }
        }
    }
    // Forget saved state for screens that were closed.
    LaunchedEffect(nav.stack.size) {
        val live = nav.stack.map { it.first }.toSet()
        (0..key).filter { it !in live }.forEach { holder.removeState(it) }
    }
}

/** Checks the saved sign-in, then goes to profiles (if the account has several) or Home. */
@Composable
private fun StartScreen(nav: Nav) {
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) {
        try {
            val me = App.loadMe()
            nav.reset(if (me.profileCount > 1 && !me.isProfile) Screen.Profiles else Screen.Home)
        } catch (e: ApiError) {
            if (e.status == 401) nav.reset(Screen.SignIn) else error = e.message
        }
    }
    Message(error?.let { "$it\n\nPress Back to check the server address." } ?: "Loading…")
    if (error != null) BackHandler { nav.reset(Screen.Server) }
}
