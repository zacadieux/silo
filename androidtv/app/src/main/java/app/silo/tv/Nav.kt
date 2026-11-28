package app.silo.tv

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.runtime.mutableStateListOf

/** One screen on the back stack. Remembers where focus and scrolling were so Back returns to the same spot. */
sealed class Route {
    var focusKey: String? = null
    private val lists = HashMap<String, LazyListState>()
    private val grids = HashMap<String, LazyGridState>()
    fun list(key: String): LazyListState = lists.getOrPut(key) { LazyListState() }
    fun grid(key: String): LazyGridState = grids.getOrPut(key) { LazyGridState() }

    class Server(val message: String? = null) : Route()
    class SignIn(val message: String? = null) : Route()
    class Startup(val askProfile: Boolean) : Route()
    class Profiles : Route()
    class Home : Route()
    class LibraryView(val library: Library) : Route()
    class Details(val id: Long) : Route()
    class Search : Route() { var query: String = "" }
    class SettingsView : Route()
    class Player(val id: Long, val start: Double = -1.0) : Route()
    class NowPlaying : Route()
}

object Nav {
    val stack = mutableStateListOf<Route>()
    val top: Route? get() = stack.lastOrNull()

    fun push(r: Route) { stack.add(r) }
    fun pop() { if (stack.size > 1) stack.removeAt(stack.size - 1) }
    fun replace(r: Route) { stack.clear(); stack.add(r) }
    /** Swap the top screen (Player -> next episode's Player). */
    fun swap(r: Route) { if (stack.isNotEmpty()) stack.removeAt(stack.size - 1); stack.add(r) }

    fun start() {
        replace(
            when {
                Session.server.isEmpty() -> Route.Server()
                Session.token.isEmpty() -> Route.SignIn()
                else -> Route.Startup(askProfile = true)
            }
        )
    }

    fun signOut(message: String? = null) {
        Music.stop()
        Session.signOut()
        replace(Route.SignIn(message))
    }

    /** Open whatever was picked on a card. */
    fun open(item: Item) {
        when (item.type) {
            "track" -> Music.playAsync(item.albumId ?: item.parentId ?: item.id, startId = item.id)
            else -> push(Route.Details(item.id))
        }
    }
}
