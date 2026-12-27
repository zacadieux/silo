package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.basicMarquee
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Border
import androidx.tv.material3.Button
import androidx.tv.material3.ButtonDefaults
import androidx.tv.material3.Card
import androidx.tv.material3.CardDefaults
import androidx.tv.material3.LocalTextStyle
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.Text
import androidx.tv.material3.darkColorScheme
import coil3.compose.AsyncImage
import com.cadicarp.silo.tv.App
import com.cadicarp.silo.tv.R
import com.cadicarp.silo.tv.data.Item

val Accent = Color(0xFFF2A93B)
val Bg = Color(0xFF121316)
val Panel = Color(0xFF1B1D22)
val Muted = Color(0xFF9A9CA3)
val TextColor = Color(0xFFECEAE6)

/** Condensed, heavy letters like a cinema marquee's, for titles only. The same face as on the web. */
val Marquee = FontFamily(Font(R.font.marquee, FontWeight.Bold))

@Composable
fun Title(text: String, size: TextUnit, modifier: Modifier = Modifier, maxLines: Int = 1) =
    Text(text, color = TextColor, fontSize = size, lineHeight = size * 1.04f, fontFamily = Marquee, fontWeight = FontWeight.Bold, maxLines = maxLines, overflow = TextOverflow.Ellipsis, modifier = modifier)

/** Year, length, rating and so on, set apart by space. */
fun metaLine(parts: List<String?>): String = parts.filterNot { it.isNullOrEmpty() }.joinToString("\u2003")

@Composable
fun SiloTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Accent,
            onPrimary = Color(0xFF1B1D22),
            surface = Panel,
            onSurface = TextColor,
            background = Bg,
            onBackground = TextColor,
            secondary = Accent,
        ),
    ) {
        CompositionLocalProvider(LocalTextStyle provides TextStyle(), content = content)
    }
}

/** Card shapes: posters for movies and shows, wide for episodes and Continue watching, square for music. */
enum class Shape(val width: Dp, val ratio: Float) { Portrait(116.dp, 2f / 3f), Wide(206.dp, 16f / 9f), Square(128.dp, 1f) }

fun shapeFor(item: Item, preferWide: Boolean = false): Shape = when {
    item.type == "album" || item.type == "artist" || item.type == "track" -> Shape.Square
    preferWide || item.type == "episode" -> Shape.Wide
    else -> Shape.Portrait
}

fun subtitleOf(item: Item): String = when (item.type) {
    "episode" -> listOfNotNull(item.seriesTitle, item.episodeCode.ifEmpty { null }).joinToString("  ")
    "series" -> if ((item.unplayed ?: 0) > 0) "${item.unplayed} unwatched" else item.year?.toString() ?: ""
    "album" -> item.artist ?: item.year?.toString() ?: ""
    "track" -> item.artist ?: ""
    "artist" -> item.childCount?.let { "$it albums" } ?: ""
    else -> item.year?.toString() ?: ""
}

fun formatTime(seconds: Double): String {
    val s = seconds.toLong().coerceAtLeast(0)
    val h = s / 3600
    val m = (s % 3600) / 60
    val x = s % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, x) else "%d:%02d".format(m, x)
}

fun formatLength(seconds: Double?): String {
    val s = seconds?.toLong() ?: return ""
    if (s <= 0) return ""
    val h = s / 3600
    val m = (s % 3600) / 60
    return when {
        h > 0 && m > 0 -> "$h h $m min"
        h > 0 -> "$h h"
        m == 0L -> "$s s"
        else -> "$m min"
    }
}

@Composable
fun PosterCard(item: Item, shape: Shape, onClick: () -> Unit, modifier: Modifier = Modifier, fill: Boolean = false, timeLeft: Boolean = false) {
    val backdrop = shape == Shape.Wide && item.type != "episode" && item.hasBackdrop
    val px = if (shape == Shape.Wide) 480 else 300
    var focused by remember { mutableStateOf(false) }
    Column(if (fill) modifier.fillMaxWidth() else modifier.width(shape.width)) {
        Card(
            onClick = onClick,
            modifier = Modifier.fillMaxWidth().aspectRatio(shape.ratio).onFocusChanged { focused = it.isFocused },
            shape = CardDefaults.shape(RoundedCornerShape(6.dp)),
            // Grows only a little, so the picked card never covers its own title.
            scale = CardDefaults.scale(focusedScale = 1.05f),
            border = CardDefaults.border(focusedBorder = Border(BorderStroke(3.dp, Accent), shape = RoundedCornerShape(6.dp))),
            colors = CardDefaults.colors(containerColor = Panel),
        ) {
            Box(Modifier.fillMaxSize()) {
                Text(
                    item.title, Modifier.align(Alignment.Center).padding(8.dp), color = Muted, fontSize = 13.sp,
                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                )
                AsyncImage(
                    model = App.api.imageUrl(item.id, px, backdrop, item.artv),
                    contentDescription = null,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
                if (item.progress > 0f) {
                    Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(4.dp).background(Color.Black.copy(alpha = 0.6f))) {
                        Box(Modifier.fillMaxWidth(item.progress).height(4.dp).background(Accent))
                    }
                }
                if (item.played && item.isVideo) {
                    Box(
                        Modifier.align(Alignment.TopEnd).padding(6.dp).clip(RoundedCornerShape(50)).background(Accent).padding(horizontal = 6.dp, vertical = 1.dp),
                    ) { Text("✓", color = Color.Black, fontSize = 12.sp, fontWeight = FontWeight.Bold) }
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        // A long title scrolls by while its card is picked.
        Text(
            item.title, color = if (focused) Color.White else TextColor, fontSize = 14.sp, fontWeight = if (focused) FontWeight.SemiBold else FontWeight.Medium,
            maxLines = 1, overflow = if (focused) TextOverflow.Clip else TextOverflow.Ellipsis,
            modifier = if (focused) Modifier.basicMarquee(iterations = Int.MAX_VALUE) else Modifier,
        )
        val left = (item.duration ?: 0.0) - (item.position ?: 0.0)
        val sub = listOfNotNull(subtitleOf(item).ifEmpty { null }, if (timeLeft && item.progress > 0f && left >= 60) "${formatLength(left)} left" else null).joinToString("  ·  ")
        if (sub.isNotEmpty()) Text(sub, color = Muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Keeps the picked card a third of the way along its row, as TV rows do. */
@OptIn(ExperimentalFoundationApi::class)
private val RowSpec = object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float =
        if (size >= containerSize) offset else offset - (containerSize * 0.3f).coerceAtMost(containerSize - size)
}

/**
 * For whole pages: nothing moves while the picked thing and the lines under it are in view, so the menu stays on screen
 * at the top of Home. Otherwise it is brought to the upper part of the screen.
 */
@OptIn(ExperimentalFoundationApi::class)
private val PageSpec = object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float {
        val below = containerSize * 0.12f // room for a card's title and details
        if (offset >= containerSize * 0.06f && offset + size + below <= containerSize) return 0f
        return offset - (containerSize * 0.38f).coerceAtMost((containerSize - size - below).coerceAtLeast(0f))
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun PageScroll(content: @Composable () -> Unit) = CompositionLocalProvider(LocalBringIntoViewSpec provides PageSpec, content = content)

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun RowScroll(content: @Composable () -> Unit) = CompositionLocalProvider(LocalBringIntoViewSpec provides RowSpec, content = content)

/** A row of buttons that scrolls sideways. The room at both ends keeps a picked button, which grows, from being cut off. */
@Composable
fun ButtonRow(modifier: Modifier = Modifier, spacing: Dp = 12.dp, state: LazyListState = rememberLazyListState(), content: LazyListScope.() -> Unit) {
    RowScroll {
        LazyRow(
            modifier = modifier.offset(x = (-10).dp),
            state = state,
            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 2.dp),
            horizontalArrangement = Arrangement.spacedBy(spacing),
            content = content,
        )
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun ItemRow(title: String, items: List<Item>, onClick: (Item) -> Unit, wide: Boolean = false, timeLeft: Boolean = false) {
    if (items.isEmpty()) return
    Column(Modifier.padding(bottom = 18.dp)) {
        Title(title, 21.sp, Modifier.padding(start = 48.dp, bottom = 10.dp))
        // Coming into a row lands on its first card (or the one last focused), not whichever is nearest.
        val first = remember { FocusRequester() }
        RowScroll {
            LazyRow(
                modifier = Modifier.focusRestorer(first),
                contentPadding = PaddingValues(horizontal = 48.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                itemsIndexed(items, key = { _, it -> it.id }) { i, item ->
                    PosterCard(item, shapeFor(item, wide), onClick = { onClick(item) }, modifier = if (i == 0) Modifier.focusRequester(first) else Modifier, timeLeft = timeLeft)
                }
            }
        }
    }
}

/** A page in the menu. Plain until it is picked, so the only filled shape on screen is what the remote is on. */
@Composable
fun NavButton(text: String, current: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Button(
        onClick = onClick,
        modifier = modifier,
        colors = ButtonDefaults.colors(
            containerColor = Color.Transparent,
            contentColor = if (current) Accent else TextColor.copy(alpha = 0.78f),
            focusedContainerColor = TextColor,
            focusedContentColor = Color(0xFF1B1D22),
        ),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 6.dp),
    ) { Text(text, fontSize = 15.sp, letterSpacing = 0.sp, fontWeight = if (current) FontWeight.Bold else FontWeight.Medium) }
}

/** The main button of a page is amber: tinted at rest, filled when picked. */
@Composable
fun SiloButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, primary: Boolean = false) {
    Button(
        onClick = onClick,
        modifier = modifier,
        colors = ButtonDefaults.colors(
            containerColor = if (primary) Accent.copy(alpha = 0.2f) else Color.White.copy(alpha = 0.1f),
            contentColor = if (primary) Accent else TextColor,
            focusedContainerColor = if (primary) Accent else TextColor,
            focusedContentColor = Color(0xFF1B1D22),
        ),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 6.dp),
    ) { Text(text, fontSize = 14.sp, letterSpacing = 0.sp, fontWeight = FontWeight.SemiBold) }
}

/** A text box that works with a remote: focus it and press OK to bring up the on-screen keyboard. */
@Composable
fun Field(
    value: String,
    onChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    password: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Text,
    imeAction: ImeAction = ImeAction.Done,
    onDone: () -> Unit = {},
) {
    var focused by remember { mutableStateOf(false) }
    Column(modifier) {
        Text(label, color = Muted, fontSize = 13.sp, modifier = Modifier.padding(bottom = 4.dp))
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = true,
            textStyle = TextStyle(color = TextColor, fontSize = 16.sp),
            cursorBrush = SolidColor(Accent),
            visualTransformation = if (password) PasswordVisualTransformation() else VisualTransformation.None,
            keyboardOptions = KeyboardOptions(keyboardType = if (password) KeyboardType.Password else keyboard, imeAction = imeAction, autoCorrectEnabled = false),
            keyboardActions = KeyboardActions(onDone = { onDone() }, onGo = { onDone() }, onNext = { onDone() }, onSearch = { onDone() }),
            modifier = Modifier
                .fillMaxWidth()
                .onFocusChanged { focused = it.isFocused }
                .clip(RoundedCornerShape(8.dp))
                .background(Color.White.copy(alpha = if (focused) 0.14f else 0.06f))
                .border(2.dp, if (focused) Accent else Color.Transparent, RoundedCornerShape(8.dp))
                .padding(horizontal = 12.dp, vertical = 10.dp),
        )
    }
}

@Composable
fun Message(text: String, modifier: Modifier = Modifier, color: Color = Muted) {
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(text, color = color, fontSize = 16.sp)
    }
}

/**
 * Full-screen backdrop that fades into the background on the left and bottom, behind headers and details.
 * [textEnd] is how far across the words reach: up to there it stays dark enough to read them over a bright picture.
 */
@Composable
fun Backdrop(url: String?, modifier: Modifier = Modifier, textEnd: Float = 0.58f) {
    if (url == null) return
    Box(modifier.fillMaxSize()) {
        AsyncImage(model = url, contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to Bg.copy(alpha = 0.94f), textEnd * 0.6f to Bg.copy(alpha = 0.84f), textEnd to Bg.copy(alpha = 0.62f), 1f to Bg.copy(alpha = if (textEnd > 0.7f) 0.2f else 0f))))
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Bg.copy(alpha = 0.5f), 0.16f to Color.Transparent, 0.36f to Bg.copy(alpha = 0.12f), 0.7f to Bg.copy(alpha = 0.93f), 1f to Bg)))
    }
}

@Composable
fun TopRow(content: @Composable RowScope.() -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 48.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) { content() }
}
