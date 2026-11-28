package app.silo.tv

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

/** For requests that must finish even after the screen that started them is gone (progress reports). */
val appScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + Dispatchers.Main)

class ApiError(val status: Int, message: String) : Exception(message)

/** Where the server is and who is signed in. Kept across restarts. */
object Session {
    private lateinit var prefs: SharedPreferences
    var server: String = ""
        private set
    var token: String = ""
        private set
    var me: Me? = null

    fun init(context: Context) {
        prefs = context.getSharedPreferences("silo", Context.MODE_PRIVATE)
        server = prefs.getString("server", "") ?: ""
        token = prefs.getString("token", "") ?: ""
    }

    fun setServer(url: String) {
        server = url
        token = ""
        me = null
        prefs.edit().putString("server", url).remove("token").apply()
    }

    fun setToken(t: String) {
        token = t
        prefs.edit().putString("token", t).apply()
    }

    fun signOut() {
        token = ""
        me = null
        prefs.edit().remove("token").apply()
    }

    /** Device apps only remember a 6-character choice: the last profile picker key. */
    fun getString(key: String): String? = prefs.getString(key, null)
    fun putString(key: String, value: String) { prefs.edit().putString(key, value).apply() }
}

/** Accepts "192.168.1.20", "nas:8096" or a full URL; defaults to http and Silo's port. */
fun normalizeServer(input: String): String {
    var s = input.trim().trimEnd('/')
    if (s.isEmpty()) return ""
    if (!s.startsWith("http://", true) && !s.startsWith("https://", true)) {
        val slash = s.indexOf('/')
        val host = if (slash >= 0) s.substring(0, slash) else s
        val rest = if (slash >= 0) s.substring(slash) else ""
        s = "http://" + (if (host.contains(':')) host else "$host:8096") + rest
    }
    return s
}

object Api {
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    private val JSON_TYPE = "application/json; charset=utf-8".toMediaType()

    fun url(path: String): String = if (path.startsWith("http", true)) path else Session.server + path

    /** Image URLs carry the token so the image loader needs no headers (same as the Roku app). */
    fun image(id: Any?, width: Int, backdrop: Boolean = false, version: String? = null): String {
        var u = "${Session.server}/api/items/$id/image?w=$width&api_key=${Session.token}"
        if (backdrop) u += "&type=backdrop"
        if (version != null) u += "&v=$version"
        return u
    }

    suspend fun raw(method: String, path: String, body: JSONObject? = null, server: String = Session.server): String =
        withContext(Dispatchers.IO) {
            val b = Request.Builder().url(if (path.startsWith("http")) path else server + path)
            if (Session.token.isNotEmpty()) b.header("Authorization", "Bearer ${Session.token}")
            val rb = if (body != null || method == "POST" || method == "PUT") (body ?: JSONObject()).toString().toRequestBody(JSON_TYPE) else null
            b.method(method, rb)
            val resp = try {
                http.newCall(b.build()).execute()
            } catch (e: IOException) {
                throw ApiError(0, "Can't reach the server at $server. Check that it is on and on the same network. (${e.message})")
            }
            resp.use { r ->
                val text = r.body?.string() ?: ""
                if (!r.isSuccessful) {
                    val msg = try { JSONObject(text).optString("error") } catch (_: Exception) { "" }
                    throw ApiError(r.code, msg.ifEmpty { "The server answered ${r.code}" })
                }
                text
            }
        }

    suspend fun obj(method: String, path: String, body: JSONObject? = null): JSONObject {
        val t = raw(method, path, body)
        return if (t.isBlank()) JSONObject() else JSONObject(t)
    }

    suspend fun get(path: String): JSONObject = obj("GET", path)
    suspend fun arr(path: String): JSONArray = JSONArray(raw("GET", path))
    suspend fun post(path: String, body: JSONObject = JSONObject()): JSONObject = obj("POST", path, body)

    // ---- calls used by the screens

    suspend fun status(server: String): JSONObject = JSONObject(raw("GET", "/api/status", server = server))
    suspend fun me(): Me = Me(get("/api/me")).also { Session.me = it }
    suspend fun profiles(): List<Profile> = get("/api/profiles").optJSONArray("profiles").objects().map { Profile(it) }
    suspend fun home(): HomeData = HomeData(get("/api/home"))
    suspend fun libraries(): List<Library> = arr("/api/libraries").objects().map { Library(it) }
    suspend fun item(id: Long): Item = Item(get("/api/items/$id"))
    suspend fun tracks(id: Long): List<Item> = arr("/api/items/$id/tracks").objects().map { Item(it) }
    suspend fun search(q: String): List<Item> =
        get("/api/search?q=" + java.net.URLEncoder.encode(q, "UTF-8")).optJSONArray("results").objects().map { Item(it) }

    suspend fun libraryItems(id: Long, type: String?, sort: String, offset: Int, limit: Int): Pair<Int, List<Item>> {
        var p = "/api/libraries/$id/items?sort=$sort&offset=$offset&limit=$limit"
        if (type != null) p += "&type=$type"
        val o = get(p)
        return o.optInt("total") to o.optJSONArray("items").objects().map { Item(it) }
    }

    suspend fun chapters(id: Long): List<Chapter> = try {
        get("/api/items/$id/chapters").optJSONArray("chapters").objects().map { Chapter(it) }
    } catch (_: Exception) { emptyList() }

    suspend fun setFavorite(id: Long, on: Boolean) {
        obj("PUT", "/api/items/$id/favorite", JSONObject().put("favorite", on))
    }

    suspend fun setPlayed(id: Long, played: Boolean) {
        post("/api/items/$id/played", JSONObject().put("played", played))
    }

    /** Fire-and-forget progress report; failures are ignored. */
    suspend fun progress(id: Long, position: Double, state: String?, method: String?) {
        try {
            val b = JSONObject().put("position", position).put("client", DeviceInfo.name)
            if (state != null) b.put("state", state)
            if (method != null) b.put("method", method)
            post("/api/items/$id/progress", b)
        } catch (_: Exception) { }
    }
}

// ---- JSON helpers

fun JSONArray?.objects(): List<JSONObject> {
    if (this == null) return emptyList()
    return (0 until length()).mapNotNull { optJSONObject(it) }
}

fun JSONObject.str(key: String): String? = if (isNull(key) || !has(key)) null else optString(key).takeIf { it.isNotEmpty() }
fun JSONObject.numOrNull(key: String): Double? = if (isNull(key) || !has(key)) null else optDouble(key).takeIf { !it.isNaN() }
fun JSONObject.intOrNull(key: String): Int? = numOrNull(key)?.toInt()
