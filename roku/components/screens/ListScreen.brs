sub init()
    m.list = m.top.findNode("list")
    m.poster = m.top.findNode("poster")
    m.backdrop = m.top.findNode("backdrop")
    m.kicker = m.top.findNode("kicker")
    m.title = m.top.findNode("title")
    m.meta = m.top.findNode("meta")
    m.hint = m.top.findNode("hint")
    m.list.observeField("itemSelected", "onSelect")
    m.first = true
end sub

sub onRestore()
    m.list.setFocus(true)
    api("GET", "/api/items/" + toStr(m.top.args.id), invalid, "onItem")
end sub

sub onItem(event as object)
    r = event.getData()
    if not r.ok
        toast(r.error)
        return
    end if
    it = r.data
    m.item = it
    isAlbum = it.type = "album" or it.type = "playlist"
    parent = invalid
    if it.ancestors <> invalid and it.ancestors.count() > 0 then parent = it.ancestors[0]
    if parent <> invalid then m.kicker.text = parent.title else m.kicker.text = toStr(it.artist)
    m.title.text = toStr(it.title)
    m.poster.uri = imageUrl(it.id, "poster", 400, it.artv)
    if isAlbum
        m.poster.height = 240
        m.backdrop.uri = ""
    else
        m.poster.height = 360
        if parent <> invalid then m.backdrop.uri = imageUrl(parent.id, "backdrop", 1280)
    end if

    kids = it.children
    if kids = invalid then kids = []
    total = 0
    for each c in kids
        total = total + num(c.duration)
    end for
    noun = " episodes"
    if isAlbum then noun = " songs"
    m.meta.text = kids.count().ToStr() + noun + Chr(10) + fmtLength(total)
    if isAlbum
        m.hint.text = "OK plays from that song. * shuffles the album."
        m.list.itemSize = [1500, 72]
        m.list.numRows = 12
    else
        m.hint.text = "OK plays. * for episode details."
        m.list.itemSize = [1500, 190]
        m.list.numRows = 5
    end if

    focus = m.list.itemFocused
    root = CreateObject("roSGNode", "ContentNode")
    focusIndex = -1
    firstUnplayed = -1
    for i = 0 to kids.count() - 1
        c = kids[i]
        n = root.createChild("ContentNode")
        n.title = toStr(c.title)
        n.addFields({ kind: c.type, subtitle: "", description: "", number: "", progress: 0.0, played: c.played = true, item: c })
        if c.type = "track"
            n.number = toStr(c.index)
            if n.number = "" then n.number = (i + 1).ToStr()
            n.subtitle = fmtTime(c.duration)
        else
            n.hdPosterUrl = imageUrl(c.id, "poster", 400, c.artv)
            n.title = toStr(c.index) + ". " + toStr(c.title)
            if c.index = invalid then n.title = toStr(c.title)
            n.subtitle = fmtLength(c.duration)
            if num(c.position) > 0 and num(c.duration) > 0
                n.progress = num(c.position) / num(c.duration)
                n.subtitle = n.subtitle + "  ·  " + fmtLength(num(c.duration) - num(c.position)) + " left"
            end if
            n.description = toStr(c.overview)
        end if
        if m.top.args.focusId <> invalid and toStr(c.id) = toStr(m.top.args.focusId) then focusIndex = i
        if firstUnplayed < 0 and c.played <> true then firstUnplayed = i
    end for
    m.list.content = root
    if m.first
        if focusIndex < 0 and not isAlbum then focusIndex = firstUnplayed
        if focusIndex > 0 then m.list.jumpToItem = focusIndex
    else if focus > 0 and focus < kids.count()
        m.list.jumpToItem = focus
    end if
    m.first = false
end sub

sub onSelect()
    c = m.item.children[m.list.itemSelected]
    if c.type = "track"
        navigate("playMusic", { id: m.item.id, startId: c.id })
    else
        start = 0
        if num(c.position) > 30 and c.played <> true then start = num(c.position)
        navigate("push", { screen: "PlayerScreen", id: c.id, start: start })
    end if
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "options" and m.item <> invalid
        if m.item.type = "album"
            navigate("playMusic", { id: m.item.id, shuffle: true })
        else
            c = m.item.children[m.list.itemFocused]
            if c <> invalid then navigate("push", { screen: "DetailsScreen", id: c.id })
        end if
        return true
    end if
    return false
end function
