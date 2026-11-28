@file:OptIn(ExperimentalTvMaterial3Api::class)

package app.silo.tv

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.ExperimentalTvMaterial3Api
import androidx.tv.material3.ListItem
import androidx.tv.material3.ListItemDefaults
import androidx.tv.material3.Text
import coil.compose.AsyncImage

@Composable
fun NowPlayingScreen(route: Route.NowPlaying) {
    val t = Music.current
    if (t == null) {
        val msg = Music.message
        if (msg != null) ErrorBox(msg) else Loading("Starting…")
        return
    }
    Row(
        Modifier.fillMaxSize().padding(64.dp).onPreviewKeyEvent { e ->
            if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
            when (e.key) {
                Key.MediaPlayPause, Key.MediaPlay, Key.MediaPause -> { Music.toggle(); true }
                Key.MediaNext -> { Music.next(); true }
                Key.MediaPrevious -> { Music.previous(); true }
                Key.MediaFastForward -> { Music.seekBy(15); true }
                Key.MediaRewind -> { Music.seekBy(-15); true }
                else -> false
            }
        },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.width(520.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.size(440.dp).clip(RoundedCornerShape(12.dp)).background(Panel)) {
                AsyncImage(model = Api.image(t.albumId ?: t.parentId ?: t.id, 600), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            }
            Spacer(Modifier.height(20.dp))
            Text(t.title, fontSize = 28.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(listOfNotNull(t.artist, t.album).joinToString("  ·  "), color = Muted, fontSize = 18.sp, maxLines = 1)
            Spacer(Modifier.height(14.dp))
            val frac = if (t.duration > 0) (Music.position / t.duration).toFloat().coerceIn(0f, 1f) else 0f
            Box(Modifier.width(440.dp).height(6.dp).clip(RoundedCornerShape(3.dp)).background(Color(0xFF3A3D44))) {
                Box(Modifier.fillMaxWidth(frac).height(6.dp).background(Amber))
            }
            Row(Modifier.width(440.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(fmtTime(Music.position), color = Muted, fontSize = 14.sp)
                Text(fmtTime(t.duration), color = Muted, fontSize = 14.sp)
            }
            Spacer(Modifier.height(18.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                TvButton("⏮", Modifier.remembered(route, "prev")) { Music.previous() }
                TvButton(if (Music.playing) "Pause" else "Play", Modifier.remembered(route, "toggle", true), primary = true) { Music.toggle() }
                TvButton("⏭", Modifier.remembered(route, "next")) { Music.next() }
                TvButton("Stop") { Music.stop(); Nav.pop() }
            }
        }
        Spacer(Modifier.width(48.dp))
        Column(Modifier.weight(1f)) {
            Text("Up next", fontSize = 20.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(start = 8.dp, bottom = 8.dp))
            LazyColumn(state = route.list("queue"), contentPadding = PaddingValues(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                itemsIndexed(Music.queue, key = { i, it -> "$i:${it.id}" }) { i, q ->
                    ListItem(
                        selected = i == Music.index,
                        onClick = { Music.jumpTo(i) },
                        modifier = Modifier.remembered(route, "q$i"),
                        colors = ListItemDefaults.colors(containerColor = Color.Transparent, focusedContainerColor = Color(0xFF2E3138), focusedContentColor = Color.White, selectedContainerColor = Color(0x33F2A93B)),
                        scale = ListItemDefaults.scale(focusedScale = 1.0f),
                        leadingContent = { Text(if (i == Music.index) "♪" else "${i + 1}", color = Muted, modifier = Modifier.width(30.dp)) },
                        headlineContent = { Text(q.title, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                        supportingContent = { Text(q.artist ?: "", color = Muted, fontSize = 13.sp, maxLines = 1) },
                        trailingContent = { Text(fmtTime(q.duration), color = Muted, fontSize = 14.sp) },
                    )
                }
            }
        }
    }
}
