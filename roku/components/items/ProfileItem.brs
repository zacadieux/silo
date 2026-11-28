sub init()
    m.ring = m.top.findNode("ring")
    m.circle = m.top.findNode("circle")
    m.initial = m.top.findNode("initial")
    m.name = m.top.findNode("name")
    m.note = m.top.findNode("note")
end sub

sub showContent()
    c = m.top.itemContent
    if c = invalid then return
    m.name.text = c.title
    m.initial.text = UCase(Left(c.title, 1))
    m.circle.blendColor = c.color
    m.note.text = c.subtitle
end sub

sub showFocus()
    f = m.top.focusPercent
    if not m.top.gridHasFocus then f = 0
    m.ring.opacity = f
end sub
