package com.cadicarp.silo.tv.data

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import okhttp3.Request
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/** What the download page says about its newest build (version.json, written by the GitHub workflow). */
@Serializable
data class Release(val versionCode: Int = 0, val versionName: String = "", val size: Long = 0, val sha256: String = "", val notes: String = "")

/**
 * Keeps the app itself up to date: looks for a newer build on Silo's GitHub page, downloads it, checks that it arrived
 * complete, and hands it to Android to install. Android only accepts it when it's signed with the same key as this copy.
 */
object Updater {
    enum class Phase { Idle, Checking, Downloading, Installing }

    var available by mutableStateOf<Release?>(null)
        private set
    var phase by mutableStateOf(Phase.Idle)
        private set
    var progress by mutableFloatStateOf(0f)
        private set

    /** The outcome of the last thing someone asked for ("up to date", or what went wrong). */
    var message by mutableStateOf("")
        private set

    private const val EVERY = 6 * 3600_000L
    private var lastCheck = 0L

    /** Looks for a newer build. By itself (asked = false) at most every few hours, and quietly. */
    fun check(asked: Boolean = false) {
        if (phase != Phase.Idle || BuildConfig.DEBUG) return
        if (!asked && System.currentTimeMillis() - lastCheck < EVERY) return
        phase = Phase.Checking
        if (asked) message = ""
        App.scope.launch(Dispatchers.Main) {
            try {
                val r = withContext(Dispatchers.IO) { latest() }
                lastCheck = System.currentTimeMillis()
                available = r.takeIf { it.versionCode > BuildConfig.VERSION_CODE }
                if (asked && available == null) message = "This is the newest version."
            } catch (e: Exception) {
                if (asked) message = "Couldn't check for updates (${e.message ?: "no connection"})."
            } finally {
                phase = Phase.Idle
            }
        }
    }

    fun install(context: Context) {
        val app = context.applicationContext
        // Pressing it again while Android's question is open (or was closed without an answer) asks again.
        if (available == null || phase == Phase.Checking || phase == Phase.Downloading) return
        phase = Phase.Downloading
        progress = 0f
        message = ""
        App.scope.launch(Dispatchers.Main) {
            try {
                // Read again: a newer build may have replaced the one found earlier.
                val r = withContext(Dispatchers.IO) { latest() }
                available = r
                val apk = withContext(Dispatchers.IO) { download(app, r) }
                phase = Phase.Installing
                withContext(Dispatchers.IO) { hand(app, apk) }
                // From here Android asks for a yes if it needs one, and tells InstallReceiver how it went.
            } catch (e: Exception) {
                failed("Update failed: ${e.message ?: e.javaClass.simpleName}")
            }
        }
    }

    internal fun failed(why: String) {
        message = why
        phase = Phase.Idle
    }

    private fun latest(): Release = App.api.http.newCall(Request.Builder().url(BuildConfig.UPDATE_URL).header("Cache-Control", "no-cache").build()).execute().use { r ->
        if (!r.isSuccessful) throw IOException("the download page answered ${r.code}")
        App.api.json.decodeFromString<Release>(r.body?.string().orEmpty())
    }

    private fun download(context: Context, release: Release): File {
        val file = File(context.cacheDir, "update.apk")
        val sha = MessageDigest.getInstance("SHA-256")
        val url = BuildConfig.UPDATE_URL.substringBeforeLast('/') + "/silo-googletv.apk"
        App.api.http.newCall(Request.Builder().url(url).build()).execute().use { r ->
            if (!r.isSuccessful) throw IOException("the download page answered ${r.code}")
            val body = r.body ?: throw IOException("nothing was sent")
            val total = release.size.takeIf { it > 0 } ?: body.contentLength()
            body.byteStream().use { from ->
                file.outputStream().use { to ->
                    val buf = ByteArray(64 * 1024)
                    var done = 0L
                    while (true) {
                        val n = from.read(buf)
                        if (n < 0) break
                        to.write(buf, 0, n)
                        sha.update(buf, 0, n)
                        done += n
                        if (total > 0) progress = (done.toFloat() / total).coerceIn(0f, 1f)
                    }
                }
            }
        }
        val got = sha.digest().joinToString("") { "%02x".format(it) }
        if (!got.equals(release.sha256, ignoreCase = true)) {
            file.delete()
            throw IOException("the download was damaged. Try again.")
        }
        return file
    }

    private fun hand(context: Context, apk: File) {
        val installer = context.packageManager.packageInstaller
        for (old in installer.mySessions) runCatching { installer.abandonSession(old.sessionId) }
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(context.packageName)
        params.setSize(apk.length())
        // Once Silo has installed one update itself, Android 12 and newer let it install the next without asking.
        if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        val id = installer.createSession(params)
        installer.openSession(id).use { s ->
            s.openWrite("silo", 0, apk.length()).use { to ->
                apk.inputStream().use { it.copyTo(to) }
                s.fsync(to)
            }
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
            s.commit(PendingIntent.getBroadcast(context, id, Intent(context, InstallReceiver::class.java), flags).intentSender)
        }
        apk.delete()
    }
}

/** Hears from Android how an update is going. When it succeeds the app is replaced, so there's nothing left to do. */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val ask = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                val shown = ask != null && runCatching { context.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess
                if (!shown) Updater.failed("Android couldn't show its install screen. Use the Downloader app this time.")
            }
            PackageInstaller.STATUS_SUCCESS -> Unit
            PackageInstaller.STATUS_FAILURE_ABORTED -> Updater.failed("Not installed. If the TV said Silo may not install apps, allow it in the TV's settings, then try again.")
            PackageInstaller.STATUS_FAILURE_CONFLICT, PackageInstaller.STATUS_FAILURE_INCOMPATIBLE ->
                Updater.failed("This copy was signed with another key. Uninstall Silo once and install it again with Downloader.")
            PackageInstaller.STATUS_FAILURE_STORAGE -> Updater.failed("The TV has too little free space for the update.")
            else -> Updater.failed("Android didn't install it: ${intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "no reason given"}")
        }
    }
}
