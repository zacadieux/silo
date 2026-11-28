sub init()
    m.bg = m.top.findNode("bg")
    m.thumb = m.top.findNode("thumb")
    m.thumbBg = m.top.findNode("thumbBg")
    m.bar = m.top.findNode("bar")
    m.num = m.top.findNode("num")
    m.title = m.top.findNode("title")
    m.meta = m.top.findNode("meta")
    m.desc = m.top.findNode("desc")
    m.check = m.top.findNode("check")
end sub

sub showContent()
    c = m.top.itemContent
    if c = invalid then return
    if c.kind = "track"
        m.bg.height = 72
        m.thumb.visible = false
        m.thumbBg.visible = false
        m.bar.visible = false
        m.desc.visible = false
        m.num.visible = true
        m.num.translation = [0, 18]
        m.num.text = c.number
        m.title.translation = [90, 16]
        m.title.width = 1100
        m.meta.translation = [1220, 18]
        m.meta.width = 240
        m.meta.horizAlign = "right"
        m.check.translation = [1460, 16]
    else
        m.bg.height = 190
        m.thumb.visible = true
        m.thumbBg.visible = true
        m.thumb.uri = c.hdPosterUrl
        m.num.visible = false
        m.desc.visible = true
        m.title.translation = [330, 16]
        m.title.width = 1100
        m.meta.translation = [330, 58]
        m.meta.width = 1100
        m.meta.horizAlign = "left"
        m.desc.translation = [330, 96]
        m.desc.width = 1130
        m.check.translation = [1440, 16]
        p = c.progress
        if p > 0.01 and p < 0.98 and not c.played
            m.bar.visible = true
            m.bar.width = Int(288 * p)
        else
            m.bar.visible = false
        end if
    end if
    m.title.text = c.title
    m.meta.text = c.subtitle
    m.desc.text = c.description
    m.check.visible = c.played
end sub

sub showFocus()
    f = m.top.focusPercent
    if not m.top.listHasFocus then f = 0
    m.bg.opacity = f
end sub
