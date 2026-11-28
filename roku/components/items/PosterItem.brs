' Sizes per shape: art width and height. Rows and grids are sized to match (see HomeScreen / LibraryScreen).
function shapeSize(shape as string) as object
    if shape = "wide" then return [400, 225]
    if shape = "square" then return [280, 280]
    if shape = "menu" then return [300, 150]
    if shape = "small" then return [180, 270]
    return [240, 360]
end function

sub init()
    m.ring = m.top.findNode("ring")
    m.frame = m.top.findNode("frame")
    m.art = m.top.findNode("art")
    m.initial = m.top.findNode("initial")
    m.barBg = m.top.findNode("barBg")
    m.bar = m.top.findNode("bar")
    m.badge = m.top.findNode("badge")
    m.badgeText = m.top.findNode("badgeText")
    m.title = m.top.findNode("title")
    m.sub = m.top.findNode("sub")
    m.menuText = m.top.findNode("menuText")
    m.check = m.top.findNode("check")
    m.art.observeField("loadStatus", "onArt")
end sub

sub showContent()
    c = m.top.itemContent
    if c = invalid then return
    size = shapeSize(c.shape)
    w = size[0]
    h = size[1]
    ' Focus border drawn on top of the artwork, inside the card, so grids never clip it.
    b = 5
    t = m.top.findNode("ringT")
    t.width = w
    t.height = b
    bo = m.top.findNode("ringB")
    bo.width = w
    bo.height = b
    bo.translation = [0, h - b]
    l = m.top.findNode("ringL")
    l.width = b
    l.height = h
    r = m.top.findNode("ringR")
    r.width = b
    r.height = h
    r.translation = [w - b, 0]
    m.frame.width = w
    m.frame.height = h
    m.art.width = w
    m.art.height = h
    m.initial.width = w
    m.initial.height = h
    m.title.translation = [0, h + 10]
    m.title.width = w
    m.sub.translation = [0, h + 42]
    m.sub.width = w

    if c.shape = "menu"
        m.frame.color = "0x23262DFF"
        m.art.visible = false
        m.initial.visible = false
        m.title.visible = false
        m.sub.visible = false
        m.menuText.visible = true
        m.menuText.width = w - 24
        m.menuText.height = h
        m.menuText.translation = [12, 0]
        m.menuText.text = c.title
        m.badge.visible = false
        m.bar.visible = false
        m.barBg.visible = false
        return
    end if

    m.menuText.visible = false
    m.title.visible = true
    m.sub.visible = true
    m.art.visible = true
    m.initial.visible = true
    m.initial.text = UCase(Left(c.title, 1))
    m.art.uri = c.hdPosterUrl
    m.title.text = c.title
    m.sub.text = c.subtitle

    p = c.progress
    if p > 0.01 and p < 0.98 and not c.played
        m.barBg.visible = true
        m.bar.visible = true
        m.barBg.translation = [0, h - 8]
        m.barBg.width = w
        m.barBg.height = 8
        m.bar.translation = [0, h - 8]
        m.bar.width = Int(w * p)
        m.bar.height = 8
    else
        m.barBg.visible = false
        m.bar.visible = false
    end if

    m.badge.translation = [w - 56, 8]
    if c.played
        m.badge.visible = true
        m.badgeText.text = ""
        m.check.visible = true
    else if c.unplayed > 0
        m.badge.visible = true
        m.check.visible = false
        m.badgeText.text = c.unplayed.ToStr()
    else
        m.badge.visible = false
    end if
end sub

sub onArt()
    ' Hide the letter placeholder once artwork arrives.
    m.initial.visible = m.art.loadStatus <> "ready"
end sub

sub showFocus()
    f = m.top.focusPercent
    if not (m.top.rowListHasFocus and m.top.gridHasFocus) then f = 0
    m.ring.opacity = f
    if f > 0.5 then m.title.color = "0xFFFFFFFF" else m.title.color = "0xD1D5DBFF"
    c = m.top.itemContent
    if c <> invalid and c.shape = "menu"
        m.ring.opacity = 0
        if f > 0.5 then m.frame.color = "0xF2A93BFF" else m.frame.color = "0x23262DFF"
        if f > 0.5 then m.menuText.color = "0x121316FF" else m.menuText.color = "0xF3F4F6FF"
    end if
end sub
