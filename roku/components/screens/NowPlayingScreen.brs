sub init()
    m.audio = m.global.audio
    m.art = m.top.findNode("art")
    m.blur = m.top.findNode("blur")
    m.title = m.top.findNode("title")
    m.artist = m.top.findNode("artist")
    m.album = m.top.findNode("album")
    m.bar = m.top.findNode("bar")
    m.time = m.top.findNode("time")
    m.stateLabel = m.top.findNode("state")
    m.upNext = m.top.findNode("upNext")
    m.audio.observeField("contentIndex", "showTrack")
    m.audio.observeField("position", "showPosition")
    m.audio.observeField("state", "showState")
end sub

sub onRestore()
    m.top.setFocus(true)
    showTrack()
end sub

function current() as dynamic
    if m.audio.content = invalid then return invalid
    i = m.audio.contentIndex
    if i < 0 then i = 0
    return m.audio.content.getChild(i)
end function

sub showTrack()
    c = current()
    if c = invalid
        m.title.text = "Nothing playing"
        m.artist.text = ""
        m.album.text = ""
        return
    end if
    m.title.text = c.title
    m.artist.text = c.artist
    m.album.text = c.album
    m.art.uri = c.hdPosterUrl
    m.blur.uri = c.hdPosterUrl
    nxt = m.audio.content.getChild(m.audio.contentIndex + 1)
    if nxt <> invalid then m.upNext.text = "Next: " + nxt.title + "  ·  " + nxt.artist else m.upNext.text = ""
    showPosition()
end sub

sub showPosition()
    c = current()
    if c = invalid then return
    d = c.duration
    p = m.audio.position
    if d > 0 then m.bar.width = Int(900 * p / d) else m.bar.width = 0
    m.time.text = fmtTime(p) + " / " + fmtTime(d)
end sub

sub showState()
    st = m.audio.state
    n = 0
    if m.audio.content <> invalid then n = m.audio.content.getChildCount()
    idx = m.audio.contentIndex
    if idx < 0 then idx = 0
    where = (idx + 1).ToStr() + " of " + n.ToStr()
    if st = "paused"
        m.stateLabel.text = "Paused  ·  " + where
    else if st = "buffering"
        m.stateLabel.text = "Loading...  ·  " + where
    else if st = "error"
        m.stateLabel.text = "This song couldn't be played: " + toStr(m.audio.errorMsg)
    else if st = "finished" or st = "stopped"
        m.stateLabel.text = "Stopped"
    else
        m.stateLabel.text = "Song " + where
    end if
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if m.audio.content = invalid then return false
    n = m.audio.content.getChildCount()
    i = m.audio.contentIndex
    if key = "play" or key = "OK"
        if m.audio.state = "playing" then m.audio.control = "pause" else m.audio.control = "resume"
        return true
    else if key = "right" or key = "fastforward"
        if i < n - 1
            m.audio.nextContentIndex = i + 1
            m.audio.control = "skipcontent"
        end if
        return true
    else if key = "left" or key = "rewind"
        if m.audio.position > 5 or i = 0
            m.audio.seek = 0
        else
            m.audio.nextContentIndex = i - 1
            m.audio.control = "skipcontent"
        end if
        return true
    else if key = "options"
        navigate("stopMusic")
        navigate("pop")
        return true
    end if
    return false
end function
