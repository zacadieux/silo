package com.cadicarp.silo.tv.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.tv.material3.ListItem
import androidx.tv.material3.ListItemDefaults
import androidx.tv.material3.Text

/** One choice in a [Picker]: what is stored, and what is shown. */
data class Option(val value: String, val label: String)

/** A list to choose from, over the current screen. Opens on the current choice; Back closes it unchanged. */
@Composable
fun Picker(title: String, options: List<Option>, selected: String, onPick: (Option) -> Unit, onDismiss: () -> Unit) {
    val start = options.indexOfFirst { it.value == selected }.coerceAtLeast(0)
    val list = rememberLazyListState(initialFirstVisibleItemIndex = (start - 3).coerceAtLeast(0))
    val focus = remember { FocusRequester() }
    Dialog(onDismissRequest = onDismiss) {
        Column(Modifier.width(440.dp).clip(RoundedCornerShape(14.dp)).background(Panel).padding(vertical = 18.dp)) {
            Text(title, color = TextColor, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 22.dp, vertical = 6.dp))
            LazyColumn(
                state = list,
                modifier = Modifier.fillMaxWidth().heightIn(max = 380.dp),
                contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                itemsIndexed(options, key = { _, o -> o.value }) { i, o ->
                    ListItem(
                        selected = o.value == selected,
                        onClick = { onPick(o) },
                        headlineContent = { Text(o.label, fontSize = 15.sp) },
                        trailingContent = { if (o.value == selected) Text("✓", fontSize = 15.sp) },
                        colors = ListItemDefaults.colors(
                            containerColor = Panel,
                            contentColor = TextColor,
                            selectedContainerColor = Accent.copy(alpha = 0.18f),
                            selectedContentColor = TextColor,
                            focusedContainerColor = TextColor,
                            focusedContentColor = Bg,
                        ),
                        modifier = if (i == start) Modifier.focusRequester(focus) else Modifier,
                    )
                }
            }
        }
        LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    }
}

/** A button that shows "Label: value" and opens a [Picker]. */
@Composable
fun PickerButton(label: String, options: List<Option>, selected: String, onPick: (Option) -> Unit, modifier: Modifier = Modifier, primary: Boolean = false) {
    var open by rememberSaveable { mutableStateOf(false) }
    val current = options.firstOrNull { it.value == selected }?.label ?: options.firstOrNull()?.label ?: ""
    SiloButton("$label: $current", { open = true }, modifier, primary = primary)
    if (open) Picker(label, options, selected, onPick = { open = false; onPick(it) }, onDismiss = { open = false })
}
