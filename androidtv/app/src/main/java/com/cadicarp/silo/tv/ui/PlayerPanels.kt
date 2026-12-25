package com.cadicarp.silo.tv.ui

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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.tv.material3.ListItem
import androidx.tv.material3.ListItemDefaults
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.data.Item
import kotlin.math.abs

/** A panel at the right of the picture. The video keeps playing, undimmed, beside it. */
@Composable
private fun SidePanel(title: String, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        val window = (LocalView.current.parent as? DialogWindowProvider)?.window
        SideEffect { window?.setDimAmount(0f) }
        Box(Modifier.fillMaxSize().padding(end = 32.dp), contentAlignment = Alignment.CenterEnd) {
            Column(
                Modifier.width(400.dp).clip(RoundedCornerShape(14.dp)).background(Panel.copy(alpha = 0.96f)).padding(vertical = 18.dp),
            ) {
                Text(
                    title, color = TextColor, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 22.dp, vertical = 6.dp),
                )
                content()
            }
        }
    }
}

/** The show's episodes, opened from the player: pick one to play it. */
@Composable
fun EpisodesPanel(playing: Item, onPick: (Item) -> Unit, onDismiss: () -> Unit) {
    var seasons by remember { mutableStateOf<List<Item>>(emptyList()) }
    var season by remember { mutableLongStateOf(playing.parentId ?: 0) }
    var episodes by remember { mutableStateOf<List<Item>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val list = rememberLazyListState()
    val focus = remember { FocusRequester() }

    LaunchedEffect(Unit) {
        val show = playing.ancestors.firstOrNull { it.type == "series" } ?: return@LaunchedEffect
        runCatching { seasons = App.api.get<Item>("/api/items/${show.id}").children }
    }
    LaunchedEffect(season) {
        runCatching { App.api.get<Item>("/api/items/$season").children }
            .onSuccess { found ->
                val first = episodes == null
                episodes = found
                val at = found.indexOfFirst { it.id == playing.id }.coerceAtLeast(0)
                list.scrollToItem((at - 1).coerceAtLeast(0))
                if (first) { withFrameNanos { }; runCatching { focus.requestFocus() } }
            }
            .onFailure { error = it.message ?: "Couldn't load the episodes" }
    }

    SidePanel(playing.seriesTitle ?: "Episodes", onDismiss) {
        if (seasons.size > 1) {
            LazyRow(contentPadding = PaddingValues(horizontal = 18.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(seasons, key = { it.id }) { s -> SiloButton(s.title, { season = s.id }, primary = s.id == season) }
            }
        }
        val eps = episodes
        if (eps == null) Text(error ?: "Loading…", color = Muted, fontSize = 14.sp, modifier = Modifier.padding(22.dp))
        else LazyColumn(
            state = list,
            modifier = Modifier.fillMaxWidth().heightIn(max = 400.dp),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            val start = eps.indexOfFirst { it.id == playing.id }.coerceAtLeast(0)
            itemsIndexed(eps, key = { _, e -> e.id }) { i, e ->
                val now = e.id == playing.id
                ListItem(
                    selected = now,
                    onClick = { if (now) onDismiss() else onPick(e) },
                    leadingContent = {
                        AsyncImage(
                            model = App.api.imageUrl(e.id, 320, version = e.artv), contentDescription = null, contentScale = ContentScale.Crop,
                            modifier = Modifier.width(96.dp).height(54.dp).clip(RoundedCornerShape(5.dp)).background(Bg),
                        )
                    },
                    headlineContent = { Text(listOfNotNull(e.index?.let { n -> "$n." }, e.title).joinToString(" "), fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis) },
                    supportingContent = {
                        val state = when {
                            now -> "Playing now"
                            e.played -> "✓ Watched"
                            e.resumeAt > 0 -> "${formatLength((e.duration ?: 0.0) - e.resumeAt)} left"
                            else -> formatLength(e.duration)
                        }
                        Text(state, fontSize = 12.sp)
                    },
                    colors = panelColors(),
                    modifier = if (i == start) Modifier.focusRequester(focus) else Modifier,
                )
            }
        }
    }
}

private val SIZES = listOf(Option("", "TV setting"), Option("s", "Small"), Option("m", "Normal"), Option("l", "Large"), Option("xl", "Extra large"))
private val BACKS = listOf(Option("", "TV setting"), Option("box", "Dark box"), Option("solid", "Black box"), Option("outline", "Outline only"))
private fun next(list: List<Option>, now: String) = list[(list.indexOfFirst { it.value == now } + 1) % list.size].value

/** Subtitle size, background and timing, changed while watching so the result shows right away. OK steps through the choices. */
@Composable
fun SubtitlePanel(shift: Double, onLook: () -> Unit, onShift: (Double?) -> Unit, onDismiss: () -> Unit) {
    var size by remember { mutableStateOf(App.settings.subtitleSize) }
    var back by remember { mutableStateOf(App.settings.subtitleBack) }
    val focus = remember { FocusRequester() }
    SidePanel("Subtitle style", onDismiss) {
        Column(Modifier.padding(horizontal = 12.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Choice("Size", SIZES.first { it.value == size }.label, Modifier.focusRequester(focus)) { size = next(SIZES, size); App.settings.subtitleSize = size; onLook() }
            Choice("Background", BACKS.first { it.value == back }.label) { back = next(BACKS, back); App.settings.subtitleBack = back; onLook() }
        }
        Spacer(Modifier.height(10.dp))
        Row(Modifier.padding(horizontal = 24.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("Timing", color = TextColor, fontSize = 14.sp, modifier = Modifier.weight(1f))
            SiloButton("− 0.25", { onShift(-0.25) })
            Text(
                if (shift == 0.0) "In sync" else "%s%.2f s".format(if (shift > 0) "+" else "−", abs(shift)),
                color = Accent, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.width(64.dp),
            )
            SiloButton("+ 0.25", { onShift(0.25) })
        }
        Text(
            "Use + if lines show too early. The picture pauses for a moment to change it, and it goes back in sync with the next video.",
            color = Muted, fontSize = 12.sp, modifier = Modifier.padding(start = 24.dp, end = 24.dp, top = 10.dp),
        )
        LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    }
}

@Composable
private fun Choice(label: String, value: String, modifier: Modifier = Modifier, onClick: () -> Unit) {
    ListItem(
        selected = false,
        onClick = onClick,
        headlineContent = { Text("$label: $value", fontSize = 15.sp) },
        colors = panelColors(),
        modifier = modifier,
    )
}

@Composable
private fun panelColors() = ListItemDefaults.colors(
    containerColor = Panel.copy(alpha = 0f),
    contentColor = TextColor,
    selectedContainerColor = Accent.copy(alpha = 0.18f),
    selectedContentColor = TextColor,
    focusedContainerColor = TextColor,
    focusedContentColor = Bg,
    focusedSelectedContainerColor = TextColor,
    focusedSelectedContentColor = Bg,
)
