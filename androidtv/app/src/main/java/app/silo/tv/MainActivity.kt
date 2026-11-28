package app.silo.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Surface
import androidx.tv.material3.SurfaceDefaults
import androidx.tv.material3.darkColorScheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Session.init(applicationContext)
        DeviceInfo.init(applicationContext)
        Music.init(applicationContext)
        if (Nav.stack.isEmpty()) Nav.start()
        setContent { SiloTheme { App() } }
    }

    override fun onDestroy() {
        if (isFinishing) Music.stop()
        super.onDestroy()
    }
}

val Amber = Color(0xFFF2A93B)
val Bg = Color(0xFF121316)
val Panel = Color(0xFF1B1D22)
val Muted = Color(0xFF9AA0AA)

@OptIn(ExperimentalTvMaterial3Api::class)
@Composable
fun SiloTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Amber,
            onPrimary = Color(0xFF1B1D22),
            background = Bg,
            surface = Panel,
            onSurface = Color(0xFFF2F2F2),
            onBackground = Color(0xFFF2F2F2),
            surfaceVariant = Color(0xFF2A2D34),
            onSurfaceVariant = Color(0xFFD0D3D8),
            border = Amber,
        )
    ) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            colors = SurfaceDefaults.colors(containerColor = Bg, contentColor = Color(0xFFF2F2F2)),
        ) { content() }
    }
}

@Composable
fun App() {
    val route = Nav.top ?: return
    BackHandler(enabled = Nav.stack.size > 1) { Nav.pop() }
    Box(Modifier.fillMaxSize()) {
        // key() gives every stack entry its own composition, so going back rebuilds the screen below with its saved state.
        key(route) {
            when (route) {
                is Route.Server -> ServerScreen(route)
                is Route.SignIn -> SignInScreen(route)
                is Route.Startup -> StartupScreen(route)
                is Route.Profiles -> ProfileScreen(route)
                is Route.Home -> HomeScreen(route)
                is Route.LibraryView -> LibraryScreen(route)
                is Route.Details -> DetailsScreen(route)
                is Route.Search -> SearchScreen(route)
                is Route.SettingsView -> SettingsScreen(route)
                is Route.Player -> PlayerScreen(route)
                is Route.NowPlaying -> NowPlayingScreen(route)
            }
        }
    }
}
