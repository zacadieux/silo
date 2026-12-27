package com.cadicarp.silo.tv

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import coil3.ImageLoader
import coil3.PlatformContext
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import coil3.request.crossfade
import com.cadicarp.silo.tv.data.Api
import com.cadicarp.silo.tv.data.Device
import com.cadicarp.silo.tv.data.Me
import com.cadicarp.silo.tv.data.Settings
import com.cadicarp.silo.tv.data.WatchNext
import com.cadicarp.silo.tv.ui.restoreTheme
import com.cadicarp.silo.tv.ui.useTheme
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/** App-wide state: settings, the server connection and who is signed in. */
object App {
    lateinit var settings: Settings
    lateinit var api: Api
    lateinit var caps: String

    /** Work that should finish even when a screen closes (e.g. telling the server where playback stopped). */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    /** The last message about where playback is. Pages wait for it (briefly) before they reload. */
    @Volatile var lastReport: Job? = null
    suspend fun reported() { withTimeoutOrNull(2_000) { lastReport?.join() } }

    var me by mutableStateOf<Me?>(null)

    private var meAt = 0L

    /** Who is signed in, and today's theme. */
    suspend fun loadMe(): Me {
        val m: Me = api.get("/api/me")
        me = m
        meAt = System.currentTimeMillis()
        m.theme?.let { useTheme(it, settings) }
        return m
    }

    /** The app can stay open for weeks: look at the season again now and then, and when it comes back on screen. */
    fun refreshMe() {
        if (me != null && System.currentTimeMillis() - meAt > 3600_000L) scope.launch { runCatching { loadMe() } }
    }

    /** Bumped when the session ends, so the UI goes back to sign-in. */
    var signedOutCount by mutableStateOf(0)
}

class SiloApp : Application(), SingletonImageLoader.Factory {
    override fun onCreate() {
        super.onCreate()
        App.settings = Settings(this)
        restoreTheme(App.settings)
        App.api = Api(App.settings)
        App.caps = Device.caps(this)
        App.api.onSignedOut = {
            App.settings.token = ""
            App.me = null
            WatchNext.clear(this)
            App.signedOutCount++
        }
    }

    override fun newImageLoader(context: PlatformContext): ImageLoader =
        ImageLoader.Builder(context)
            .components { add(OkHttpNetworkFetcherFactory(callFactory = { App.api.http })) }
            .crossfade(true)
            .build()
}
