package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

/** Turns once in 0.9 seconds, also when the TV has animations switched off: a wheel that stands still looks stuck. */
@Composable
fun LoadingWheel(modifier: Modifier = Modifier) {
    var angle by remember { mutableFloatStateOf(0f) }
    LaunchedEffect(Unit) {
        val start = withFrameNanos { it }
        while (true) withFrameNanos { angle = (it - start) % 900_000_000L / 900_000_000f * 360f }
    }
    Canvas(modifier.size(52.dp).semantics { contentDescription = "Loading" }) {
        val line = 4.dp.toPx()
        val at = Offset(line / 2, line / 2)
        val box = Size(size.width - line, size.height - line)
        drawArc(Color.White.copy(alpha = 0.18f), 0f, 360f, false, at, box, style = Stroke(line))
        drawArc(Accent, angle, 90f, false, at, box, style = Stroke(line, cap = StrokeCap.Round))
    }
}
