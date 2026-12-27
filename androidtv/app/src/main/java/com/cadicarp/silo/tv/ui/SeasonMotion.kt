package com.cadicarp.silo.tv.ui

import android.provider.Settings
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.platform.LocalContext
import com.cadicarp.silo.tv.App
import kotlinx.coroutines.delay
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.sin
import kotlin.random.Random

// Gentle weather behind the home screen: snow, petals, fireflies, leaves, bats. The same as on the web (public/season.js).
// Every particle's place follows from the time alone, and there are few of them, to stay light on small TV boxes.

private const val TAU = (2 * PI).toFloat()

private class Particle(r: Random) {
    val x = r.nextFloat()
    val y = r.nextFloat()
    val a = r.nextFloat()
    val b = r.nextFloat()
    val c = r.nextFloat()
    val d = r.nextFloat()
}

private class Layer(count: Int, val draw: DrawScope.(Particle, Float) -> Unit) {
    val particles = List(count) { Particle(Random.Default) }
}

/** Falls from just above the top to just below the bottom, swaying, then starts again. Speeds are in dp a second. */
private fun DrawScope.fall(p: Particle, t: Float, speed: Float, sway: Float): Offset {
    val v = speed * density * t
    val y = (p.y + v * (0.6f + p.a * 0.8f) / size.height) % 1.1f - 0.05f
    val x = (p.x + v * 0.18f / size.width) % 1.06f - 0.03f
    return Offset(x * size.width + sin(t * (0.4f + p.b * 0.5f) + p.c * TAU) * sway * density, y * size.height)
}

private val snow: DrawScope.(Particle, Float) -> Unit = { p, t ->
    drawCircle(Color.White, (0.9f + p.a * 1.7f) * density, fall(p, t, 20f, 14f), alpha = 0.3f + p.d * 0.45f)
}

/** A petal or leaf that turns over as it comes down. */
private fun drift(colors: List<Color>, length: Float, speed: Float): DrawScope.(Particle, Float) -> Unit {
    val leaf = Path().apply {
        moveTo(-1f, 0f)
        quadraticTo(0f, -0.95f, 1f, 0f)
        quadraticTo(0f, 0.95f, -1f, 0f)
    }
    return { p, t ->
        val at = fall(p, t, speed, 28f)
        val s = length * density * (0.7f + p.a * 0.6f)
        withTransform({
            translate(at.x, at.y)
            rotate((p.c * TAU + t * (p.b - 0.5f) * 1.6f) * 57.3f, Offset.Zero)
            scale(s, s * (0.35f + 0.65f * abs(cos(t * (0.7f + p.d) + p.a * TAU))), Offset.Zero)
        }) { drawPath(leaf, colors[(p.d * colors.size).toInt().coerceAtMost(colors.lastIndex)], alpha = 0.8f) }
    }
}

private val firefly: DrawScope.(Particle, Float) -> Unit = { p, t ->
    val at = Offset(
        (p.x + 0.05f * sin(t * 0.13f * (1 + p.a) + p.b * TAU)) * size.width,
        (0.12f + p.y * 0.8f + 0.05f * sin(t * 0.21f * (1 + p.c) + p.d * TAU)) * size.height,
    )
    val glow = max(0f, sin(t * (0.5f + p.c * 0.5f) + p.a * TAU))
    drawCircle(Color(0xFFFFE27A), 9 * density, at, alpha = glow * 0.2f)
    drawCircle(Color(0xFFFFE27A), 2.1f * density, at, alpha = glow * 0.95f)
}

private val wings = Path()
private val bat: DrawScope.(Particle, Float) -> Unit = { p, t ->
    val right = p.c < 0.5f
    val u = (p.x + t * (26 + p.a * 22) * density / size.width) % 1.2f
    val flap = sin(t * (7 + p.b * 3) + p.d * TAU)
    val s = (8 + p.a * 7) * density
    wings.rewind()
    for (k in intArrayOf(1, -1)) {
        wings.moveTo(0f, -0.25f)
        wings.quadraticTo(k * 0.7f, -(0.55f + flap * 0.7f), k * 1.6f, -flap * 0.75f)
        wings.quadraticTo(k * 1.05f, 0.1f - flap * 0.3f, k * 0.7f, 0.32f - flap * 0.2f)
        wings.quadraticTo(k * 0.35f, 0.12f, 0f, 0.55f)
        wings.close()
    }
    val x = (if (right) u - 0.1f else 1.1f - u) * size.width
    val y = (0.12f + p.y * 0.5f) * size.height + sin(t * 0.9f + p.d * TAU) * 16 * density
    withTransform({
        translate(x, y)
        scale(s, s, Offset.Zero)
    }) { drawPath(wings, Color(0xFF4A3866)) }
}

/** A small light that comes and goes in the upper part. */
private val twinkle: DrawScope.(Particle, Float) -> Unit = { p, t ->
    val on = max(0f, sin(t * (0.6f + p.b * 0.7f) + p.c * TAU))
    val colors = listOf(Color(0xFFFFD76A), Color(0xFFFF8A7D), Color(0xFF8FE0AE), Color(0xFFA9D4FF))
    drawCircle(colors[(p.d * 4).toInt().coerceAtMost(3)], (1f + p.a * 1.3f) * density * on, Offset(p.x * size.width, (0.05f + p.y * 0.6f) * size.height), alpha = on * 0.9f)
}

private fun layersFor(season: String): List<Layer> = when (season) {
    "winter" -> listOf(Layer(45, snow))
    "spring" -> listOf(Layer(18, drift(listOf(Color(0xFFFFD3E0), Color(0xFFF7B3C9), Color(0xFFF09AB8)), 5f, 18f)))
    "summer" -> listOf(Layer(18, firefly))
    "autumn" -> listOf(Layer(17, drift(listOf(Color(0xFFE8813A), Color(0xFFD2572B), Color(0xFFF0B04A), Color(0xFFA8562A)), 6.5f, 22f)))
    "halloween" -> listOf(Layer(6, bat))
    "christmas" -> listOf(Layer(36, snow), Layer(12, twinkle))
    else -> emptyList()
}

/** Goes between the backdrop and the rows of Home. Nothing for Classic, when switched off, or when the TV has animations off. */
@Composable
fun SeasonMotion() {
    val context = LocalContext.current
    val wanted = App.me?.prefs?.animations != false
    val allowed = remember { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f }
    val season = seasonName
    val layers = remember(season) { layersFor(season) }
    if (!wanted || !allowed || layers.isEmpty()) return
    var time by remember { mutableFloatStateOf(100f) }
    // About 30 pictures a second. Frames stop coming while another screen (the player, the TV's home) is in front.
    LaunchedEffect(Unit) {
        val start = withFrameNanos { it }
        while (true) {
            delay(24)
            withFrameNanos { time = 100f + (it - start) / 1_000_000_000f }
        }
    }
    Canvas(Modifier.fillMaxSize()) {
        for (layer in layers) for (p in layer.particles) layer.draw(this, p, time)
    }
}
