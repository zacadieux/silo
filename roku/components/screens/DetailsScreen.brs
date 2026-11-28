sub init()
    m.backdrop = m.top.findNode("backdrop")
    m.poster = m.top.findNode("poster")
    m.posterBg = m.top.findNode("posterBg")
    m.kicker = m.top.findNode("kicker")
    m.title = m.top.findNode("title")
    m.meta = m.top.findNode("meta")
    m.genres = m.top.findNode("genres")
    m.overview = m.top.findNode("overview")
    m.buttons = m.top.findNode("buttons")
    m.children = m.top.findNode("children")
    m.buttons.observeField("buttonSelected", "onButton")
    m.children.observeField("rowItemSelected", "onChild")
    f = CreateObject("roSGNode", "Font")
    f.uri = "pkg:/fonts/Inter-Medium.ttf"
    f.size = 30
    m.children.rowLabelFont = f
    m.item = invalid
    m.focusOn = "buttons"
end sub

sub onRestore()
    load()
    if m.focusOn = "children" and m.children.visible then m.children.setFocus(true) else m.buttons.setFocus(true)
end sub

sub load()
    api("GET", "/api/items/" + toStr(m.top.args.id), invalid, "onItem")
end sub

sub onItem(event as object)
    r = event.getData()
    navigate("launchReady")
    if not r.ok
        toast(r.error)
        navigate("pop")
        return
    end if
    it = r.data
    m.item = it
    t = it.type
    if t = "season" or t = "album"
        ' Lists have their own screen.
        navigate("pop")
        openItem(it)
        return
    end if

    square = t = "artist"
    if square
        m.poster.height = 340
        m.posterBg.height = 340
    else
        m.poster.height = 510
        m.posterBg.height = 510
    end if
    if t = "episode"
        m.poster.height = 191
        m.posterBg.height = 191
    end if
    m.poster.uri = imageUrl(it.id, "poster", 500, it.artv)
    if it.hasBackdrop = true then m.backdrop.uri = imageUrl(it.id, "backdrop", 1920, it.artv) else m.backdrop.uri = ""

    kicker = ""
    if t = "episode"
        kicker = toStr(it.seriesTitle) + "  ·  " + epCode(it)
    else if t = "series"
        kicker = "Show"
    else if t = "artist"
        kicker = "Artist"
    end if
    m.kicker.text = kicker
    m.title.text = toStr(it.title)
    ' Stack the text blocks by their real heights so short titles and plots leave no gaps.
    y = 160 + m.title.boundingRect().height + 14
    m.meta.translation = [500, y]
    m.meta.text = metaLine(it)
    if m.meta.text <> "" then y = y + 46
    m.genres.translation = [500, y]
    m.genres.text = toStr(it.genres)
    if m.genres.text <> "" then y = y + 44
    hasRow = t = "series" or t = "artist"
    if hasRow then m.overview.maxLines = 3 else m.overview.maxLines = 6
    m.overview.translation = [500, y + 12]
    m.overview.text = toStr(it.overview)
    if m.overview.text <> "" then y = y + 12 + m.overview.boundingRect().height
    bY = y + 44
    if hasRow and bY > 560 then bY = 560
    if bY > 900 then bY = 900
    m.buttons.translation = [500, bY]

    m.actions = []
    if t = "movie" or t = "episode"
        if num(it.position) > 30 and not it.played
            addAction("Resume " + fmtTime(it.position), "resume")
            addAction("Play from start", "start")
        else
            addAction("Play", "start")
        end if
    else if t = "series"
        up = it.nextUp
        if up <> invalid
            if num(up.position) > 30 then addAction("Resume " + epCode(up), "nextUp") else addAction("Play " + epCode(up), "nextUp")
        else if it.children <> invalid and it.children.count() > 0
            ' Everything is watched: offer the episodes instead of leaving no way to play.
            addAction("Episodes", "episodes")
        end if
    else if t = "artist"
        addAction("Play all", "playAll")
        addAction("Shuffle", "shuffle")
    end if
    if t = "episode" then addAction("All episodes", "season")
    if t <> "artist"
        if it.played = true or (it.unplayed <> invalid and it.unplayed = 0 and num(it.childCount) > 0) then addAction("Mark unwatched", "unwatched") else addAction("Mark watched", "watched")
    end if
    if it.favorite = true then addAction("Remove favorite", "unfavorite") else addAction("Add to favorites", "favorite")
    labels = []
    for each a in m.actions
        labels.push(a.label)
    end for
    m.buttons.buttons = labels

    if hasRow and it.children <> invalid and it.children.count() > 0
        root = CreateObject("roSGNode", "ContentNode")
        row = root.createChild("ContentNode")
        if t = "series" then row.title = "Seasons" else row.title = "Albums"
        for each c in it.children
            n = cardNode(c, "small")
            if t = "series" and c.unplayed <> invalid then n.unplayed = c.unplayed
            row.appendChild(n)
        end for
        m.children.content = root
        m.children.visible = true
    else
        m.children.visible = false
    end if
    if m.focusOn = "children" and m.children.visible then m.children.setFocus(true) else m.buttons.setFocus(true)
end sub

sub addAction(label as string, action as string)
    m.actions.push({ label: label, action: action })
end sub

function metaLine(it as object) as string
    parts = []
    if it.year <> invalid then parts.push(toStr(it.year))
    if it.contentRating <> invalid then parts.push(it.contentRating)
    if it.type = "movie" or it.type = "episode"
        if it.duration <> invalid then parts.push(fmtLength(it.duration))
    else if it.type = "series" and it.children <> invalid
        n = it.children.count()
        if n = 1 then parts.push("1 season") else parts.push(n.ToStr() + " seasons")
    else if it.type = "artist" and it.children <> invalid
        n = it.children.count()
        if n = 1 then parts.push("1 album") else parts.push(n.ToStr() + " albums")
    end if
    if it.rating <> invalid and num(it.rating) > 0 then parts.push("Rated " + toStr(Int(num(it.rating) * 10) / 10))
    if (it.type = "movie" or it.type = "episode") and num(it.duration) > 0
        left = num(it.duration)
        if num(it.position) > 30 and it.played <> true then left = left - num(it.position)
        parts.push("Ends at " + clockAfter(left))
    end if
    if it.height <> invalid and num(it.height) >= 2000 then parts.push("4K")
    if it.height <> invalid and num(it.height) >= 1000 and num(it.height) < 2000 then parts.push("HD")
    return parts.join("  ·  ")
end function

sub onButton()
    a = m.actions[m.buttons.buttonSelected].action
    it = m.item
    if a = "resume"
        navigate("push", { screen: "PlayerScreen", id: it.id, start: num(it.position) })
    else if a = "start"
        navigate("push", { screen: "PlayerScreen", id: it.id, start: 0 })
    else if a = "nextUp"
        navigate("push", { screen: "PlayerScreen", id: it.nextUp.id, start: num(it.nextUp.position) })
    else if a = "playAll"
        navigate("playMusic", { id: it.id })
    else if a = "shuffle"
        navigate("playMusic", { id: it.id, shuffle: true })
    else if a = "episodes"
        navigate("push", { screen: "ListScreen", id: it.children[0].id })
    else if a = "season"
        navigate("push", { screen: "ListScreen", id: it.parentId, focusId: it.id })
    else if a = "watched" or a = "unwatched"
        api("POST", "/api/items/" + toStr(it.id) + "/played", { played: a = "watched" }, "onChanged")
    else if a = "favorite" or a = "unfavorite"
        api("PUT", "/api/items/" + toStr(it.id) + "/favorite", { favorite: a = "favorite" }, "onChanged")
    end if
end sub

sub onChanged(event as object)
    r = event.getData()
    if not r.ok then toast(r.error)
    load()
end sub

sub onChild()
    f = m.children.rowItemSelected
    c = m.children.content.getChild(f[0]).getChild(f[1])
    openItem(c.item)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "down" and m.buttons.isInFocusChain() and m.children.visible
        m.focusOn = "children"
        m.children.setFocus(true)
        return true
    else if key = "up" and m.children.isInFocusChain()
        m.focusOn = "buttons"
        m.buttons.setFocus(true)
        return true
    else if key = "play" and m.item <> invalid
        t = m.item.type
        if t = "movie" or t = "episode"
            start = 0
            if num(m.item.position) > 30 and not m.item.played then start = num(m.item.position)
            navigate("push", { screen: "PlayerScreen", id: m.item.id, start: start })
            return true
        end if
    end if
    return false
end function

' The local clock time `seconds` from now, like "9:41 pm".
function clockAfter(seconds as float) as string
    dt = CreateObject("roDateTime")
    dt.FromSeconds(dt.AsSeconds() + Int(seconds))
    dt.ToLocalTime()
    h = dt.GetHours()
    mi = dt.GetMinutes()
    ampm = "am"
    if h >= 12 then ampm = "pm"
    h = h mod 12
    if h = 0 then h = 12
    mm = mi.ToStr()
    if mi < 10 then mm = "0" + mm
    return h.ToStr() + ":" + mm + " " + ampm
end function
