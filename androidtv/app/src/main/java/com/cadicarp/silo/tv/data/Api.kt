package com.cadicarp.silo.tv.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class ApiError(val status: Int, message: String) : Exception(message)

/** Saved settings: which server, the sign-in token and playback options. */
class Settings(context: Context) {
    private val sp = context.getSharedPreferences("silo", Context.MODE_PRIVATE)
    var server: String
        get() = sp.getString("server", "") ?: ""
        set(v) = sp.edit().putString("server", v).apply()
    var token: String
        get() = sp.getString("token", "") ?: ""
        set(v) = sp.edit().putString("token", v).apply()
    var directPlay: Boolean
        get() = sp.getBoolean("directPlay", true)
        set(v) = sp.edit().putBoolean("directPlay", v).apply()

    /** How text subtitles look on this TV: "" follows the TV's own caption settings. */
    var subtitleSize: String
        get() = sp.getString("subtitleSize", "") ?: ""
        set(v) = sp.edit().putString("subtitleSize", v).apply()
    var subtitleBack: String
        get() = sp.getString("subtitleBack", "") ?: ""
        set(v) = sp.edit().putString("subtitleBack", v).apply()

    /** The last theme, so the app opens in the right colors before the server answers. */
    var theme: String
        get() = sp.getString("theme", "") ?: ""
        set(v) = sp.edit().putString("theme", v).apply()

    /** The last order picked in each library. */
    fun sortOf(library: Long): String = sp.getString("sort.$library", "title") ?: "title"
    fun saveSort(library: Long, sort: String) = sp.edit().putString("sort.$library", sort).apply()
}

/** Talks to the Silo server with the same endpoints the web and Roku apps use. */
class Api(private val settings: Settings) {
    val http: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .build()

    val json = Json { ignoreUnknownKeys = true; coerceInputValues = true; explicitNulls = false; isLenient = true }

    /** Called when the server says the session is no longer valid. */
    var onSignedOut: (() -> Unit)? = null

    val server: String get() = settings.server.trimEnd('/')
    val token: String get() = settings.token

    fun abs(path: String): String = if (path.startsWith("http", ignoreCase = true)) path else server + path

    fun imageUrl(id: Long, width: Int, backdrop: Boolean = false, version: String? = null): String {
        val sb = StringBuilder("$server/api/items/$id/image?w=$width&api_key=${enc(token)}")
        if (backdrop) sb.append("&type=backdrop")
        if (version != null) sb.append("&v=").append(enc(version))
        return sb.toString()
    }

    suspend fun raw(method: String, path: String, body: Map<String, Any?>? = null, base: String = server): String = withContext(Dispatchers.IO) {
        if (base.isEmpty()) throw ApiError(0, "No server set")
        val b = Request.Builder().url(base + path).header("Accept", "application/json")
        if (token.isNotEmpty()) b.header("Authorization", "Bearer $token")
        val rb = if (method == "GET") null else toJson(body ?: emptyMap<String, Any?>()).toString().toRequestBody(JSON)
        b.method(method, rb)
        try {
            http.newCall(b.build()).execute().use { r ->
                val text = r.body?.string().orEmpty()
                if (!r.isSuccessful) {
                    val msg = runCatching { json.parseToJsonElement(text).jsonObject["error"]?.jsonPrimitive?.content }.getOrNull()
                    if (r.code == 401 && token.isNotEmpty()) onSignedOut?.invoke()
                    throw ApiError(r.code, msg ?: "The server answered ${r.code}")
                }
                text
            }
        } catch (e: IOException) {
            throw ApiError(0, "Can't reach the server (${e.message ?: e.javaClass.simpleName})")
        } catch (e: IllegalArgumentException) {
            throw ApiError(0, "That server address isn't valid")
        }
    }

    suspend inline fun <reified T> get(path: String): T = json.decodeFromString(raw("GET", path))
    suspend inline fun <reified T> post(path: String, body: Map<String, Any?> = emptyMap()): T = json.decodeFromString(raw("POST", path, body))
    suspend inline fun <reified T> put(path: String, body: Map<String, Any?> = emptyMap()): T = json.decodeFromString(raw("PUT", path, body))
    suspend fun send(method: String, path: String, body: Map<String, Any?> = emptyMap()) { raw(method, path, body) }

    companion object {
        private val JSON = "application/json".toMediaType()
        fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

        fun toJson(v: Any?): JsonElement = when (v) {
            null -> JsonNull
            is JsonElement -> v
            is String -> JsonPrimitive(v)
            is Number -> JsonPrimitive(v)
            is Boolean -> JsonPrimitive(v)
            is Map<*, *> -> JsonObject(v.entries.associate { (k, x) -> k.toString() to toJson(x) })
            is List<*> -> kotlinx.serialization.json.JsonArray(v.map { toJson(it) })
            else -> JsonPrimitive(v.toString())
        }
    }
}
