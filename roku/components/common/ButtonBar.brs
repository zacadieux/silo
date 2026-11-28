sub init()
    m.items = []
    m.top.observeField("focusedChild", "paint")
end sub

sub build()
    m.top.removeChildrenIndex(m.top.getChildCount(), 0)
    m.items = []
    x = 0
    labels = m.top.buttons
    if labels = invalid then labels = []
    for each text in labels
        g = m.top.createChild("Group")
        if m.top.vertical then g.translation = [0, x] else g.translation = [x, 0]
        bg = g.createChild("Rectangle")
        lbl = g.createChild("Label")
        font = CreateObject("roSGNode", "Font")
        font.uri = "pkg:/fonts/Inter-Medium.ttf"
        font.size = 30
        lbl.font = font
        lbl.text = text
        w = lbl.boundingRect().width + 72
        if w < m.top.minWidth or m.top.vertical then w = m.top.minWidth
        bg.width = w
        bg.height = 76
        lbl.width = w
        lbl.height = 76
        lbl.horizAlign = "center"
        lbl.vertAlign = "center"
        m.items.push({ bg: bg, label: lbl })
        if m.top.vertical then x = x + 76 + m.top.spacing else x = x + w + m.top.spacing
    end for
    m.top.barWidth = x - m.top.spacing
    if m.top.buttonFocused >= m.items.count() then m.top.buttonFocused = 0
    paint()
end sub

sub onFocusButton()
    i = m.top.focusButton
    if i >= 0 and i < m.items.count()
        m.top.buttonFocused = i
        paint()
    end if
end sub

sub paint()
    active = m.top.hasFocus()
    for i = 0 to m.items.count() - 1
        it = m.items[i]
        if active and i = m.top.buttonFocused
            it.bg.color = "0xF2A93BFF"
            it.label.color = "0x121316FF"
        else if i = m.top.buttonFocused
            it.bg.color = "0x3A3F4AFF"
            it.label.color = "0xF3F4F6FF"
        else
            it.bg.color = "0x262A32FF"
            it.label.color = "0xC9CDD3FF"
        end if
    end for
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press or m.items.count() = 0 then return false
    i = m.top.buttonFocused
    prevKey = "left"
    nextKey = "right"
    if m.top.vertical
        prevKey = "up"
        nextKey = "down"
    end if
    if key = prevKey
        if i > 0
            m.top.buttonFocused = i - 1
            paint()
        end if
        return true
    else if key = nextKey
        if i < m.items.count() - 1
            m.top.buttonFocused = i + 1
            paint()
        end if
        return true
    else if key = "OK"
        m.top.buttonSelected = i
        return true
    end if
    return false
end function
