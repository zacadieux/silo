sub init()
    m.rows = m.top.findNode("rows")
    m.backdrop = m.top.findNode("backdrop")
    m.heroTitle = m.top.findNode("heroTitle")
    m.heroSub = m.top.findNode("heroSub")
    m.empty = m.top.findNode("empty")
    m.heroPlot = m.top.findNode("heroPlot")
    m.plotTimer = m.top.findNode("plotTimer")
    m.plotTimer.observeField("fire", "loadPlot")
    m.plots = {}
    m.plotId = ""
    m.rows.rowLabelFont = makeFont("pkg:/fonts/Inter-Medium.ttf", 30)
    m.rows.observeField("rowItemFocused", "onFocus")
    m.rows.observeField("rowItemSelected", "onSelect")
    m.loaded = false
end sub

function makeFont(uri as string, size as integer) as object
    f = CreateObject("roSGNode", "Font")
    f.uri = uri
    f.size = size
    return f
end function

sub onRestore()
    prof = m.global.me
    who = toStr(prof.displayName)
    if prof.kid = true then who = who + "  ·  Kids"
    m.top.findNode("who").text = who
    m.rows.setFocus(true)
    api("GET", "/api/home", invalid, "onHome")
end sub

sub onHome(event as object)
    r = event.getData()
    navigate("launchReady")
    if not r.ok
        toast(r.error)
        return
    end if
    h = r.data
    m.rowData = []
    root = CreateObject("roSGNode", "ContentNode")
    sizes = []
    heights = []

    ' Shortcuts first: one tile per library, then Search, Profiles and Settings.
    menu = root.createChild("ContentNode")
    menu.title = ""
    for each lib in h.latest
        menu.appendChild(menuNode(lib.name, "library", { id: lib.id, name: lib.name, type: lib.type }))
    end for
    if m.global.audio.content <> invalid then menu.appendChild(menuNode("Now playing", "nowPlaying"))
    menu.appendChild(menuNode("Search", "search"))
    if num(m.global.me.profileCount) > 1 then menu.appendChild(menuNode("Switch profile", "profiles"))
    menu.appendChild(menuNode("Settings", "settings"))
    addRow(sizes, heights, "menu", "menu")

    hasMedia = false
    if addItems(root, "Continue watching", h.resume, "wide", sizes, heights, "resume") then hasMedia = true
    if addItems(root, "Next up", h.nextUp, "wide", sizes, heights, "resume") then hasMedia = true
    if addItems(root, "Favorites", h.favorites, "portrait", sizes, heights, "open") then hasMedia = true
    for each lib in h.latest
        shape = "portrait"
        if lib.type = "music" then shape = "square"
        if addItems(root, "New in " + lib.name, lib.items, shape, sizes, heights, "open") then hasMedia = true
    end for
    m.empty.visible = not hasMedia

    focus = m.rows.rowItemFocused
    m.rows.rowItemSize = sizes
    m.rows.rowHeights = heights
    m.rows.content = root
    if m.loaded and focus <> invalid and focus.count() = 2 and focus[0] < root.getChildCount()
        row = root.getChild(focus[0])
        col = focus[1]
        if col >= row.getChildCount() then col = row.getChildCount() - 1
        if col < 0 then col = 0
        m.rows.jumpToRowItem = [focus[0], col]
    else
        ' Start on the libraries row; Down brings each row up to the same spot.
        m.rows.jumpToRowItem = [0, 0]
    end if
    m.loaded = true
end sub

sub addRow(sizes as object, heights as object, shape as string, kind as string)
    s = sizeFor(shape)
    sizes.push(s)
    ' Item height plus room for the row title.
    if shape = "menu" then heights.push(s[1] + 70) else heights.push(s[1] + 64)
    m.rowData.push({ kind: kind, shape: shape })
end sub

function sizeFor(shape as string) as object
    if shape = "wide" then return [400, 300]
    if shape = "square" then return [280, 360]
    if shape = "menu" then return [300, 150]
    return [240, 440]
end function

function addItems(root as object, title as string, items as dynamic, shape as string, sizes as object, heights as object, kind as string) as boolean
    if items = invalid or items.count() = 0 then return false
    row = root.createChild("ContentNode")
    row.title = title
    for each it in items
        row.appendChild(cardNode(it, shape))
    end for
    addRow(sizes, heights, shape, kind)
    return true
end function

sub onFocus()
    f = m.rows.rowItemFocused
    if f = invalid or f.count() < 2 or m.rows.content = invalid then return
    row = m.rows.content.getChild(f[0])
    if row = invalid then return
    c = row.getChild(f[1])
    if c = invalid then return
    if c.kind = "menu"
        m.plotId = ""
        m.heroPlot.text = ""
        m.heroTitle.text = c.title
        m.heroSub.text = ""
        if c.action = "library" then m.heroSub.text = "Browse everything in " + c.title
        if c.action = "search" then m.heroSub.text = "Find movies, shows, episodes and music"
        if c.action = "profiles" then m.heroSub.text = "Change who's watching"
        if c.action = "settings" then m.heroSub.text = "Server, direct play, sign out and app info"
        if c.action = "nowPlaying" then m.heroSub.text = "Back to the music"
        placeHeroSub()
        return
    end if
    it = c.item
    m.heroTitle.text = c.title
    m.heroSub.text = heroLine(it)
    showPlot(it)
    placeHeroSub()
    if it.hasBackdrop = true and it.type <> "episode"
        m.backdrop.uri = imageUrl(it.id, "backdrop", 1280, it.artv)
    else
        m.backdrop.uri = imageUrl(it.id, "poster", 1280, it.artv)
    end if
end sub

function heroLine(it as object) as string
    parts = []
    if it.type = "episode"
        if it.seriesTitle <> invalid then parts.push(it.seriesTitle)
        parts.push(epCode(it))
    else if it.year <> invalid
        parts.push(toStr(it.year))
    end if
    if it.contentRating <> invalid then parts.push(it.contentRating)
    if it.duration <> invalid and it.type <> "track" then parts.push(fmtLength(it.duration))
    if num(it.position) > 0 and num(it.duration) > 0
        parts.push(fmtLength(it.duration - it.position) + " left")
    end if
    return parts.join("  ·  ")
end function

sub onSelect()
    f = m.rows.rowItemSelected
    row = m.rows.content.getChild(f[0])
    c = row.getChild(f[1])
    kind = m.rowData[f[0]].kind
    if c.kind = "menu"
        a = c.action
        if a = "library"
            navigate("push", { screen: "LibraryScreen", library: c.item })
        else if a = "search"
            navigate("push", { screen: "SearchScreen" })
        else if a = "profiles"
            navigate("replace", { screen: "ProfileScreen" })
        else if a = "settings"
            navigate("push", { screen: "SettingsScreen" })
        else if a = "nowPlaying"
            navigate("push", { screen: "NowPlayingScreen" })
        end if
    else if kind = "resume"
        navigate("push", { screen: "PlayerScreen", id: c.item.id, start: num(c.item.position) })
    else
        openItem(c.item)
    end if
end sub

' * on a card: quick actions without opening the title.
function focusedCard() as dynamic
    f = m.rows.rowItemFocused
    if f = invalid or f.count() < 2 or m.rows.content = invalid then return invalid
    row = m.rows.content.getChild(f[0])
    if row = invalid then return invalid
    c = row.getChild(f[1])
    if c = invalid or c.kind = "menu" then return invalid
    m.cardRowKind = m.rowData[f[0]].kind
    return c
end function

function onKeyEvent(key as string, press as boolean) as boolean
    if not press or key <> "options" then return false
    c = focusedCard()
    if c = invalid then return false
    it = c.item
    m.cardItem = it
    m.cardActions = []
    labels = []
    addCardAction(labels, "Open", "open")
    if it.type = "movie" or it.type = "episode" or it.type = "series"
        if c.played then addCardAction(labels, "Mark unwatched", "unwatched") else addCardAction(labels, "Mark watched", "watched")
    end if
    if m.cardRowKind = "resume" and num(it.position) > 0 then addCardAction(labels, "Remove from Continue watching", "forget")
    if it.favorite = true then addCardAction(labels, "Remove favorite", "unfavorite") else addCardAction(labels, "Add to favorites", "favorite")
    if it.type = "episode" and it.seriesTitle <> invalid then addCardAction(labels, "Go to " + it.seriesTitle, "show")
    m.cardDlg = messageDialog(toStr(it.title), [itemSubtitle(it)], labels, "onCardAction")
    return true
end function

sub addCardAction(labels as object, label as string, action as string)
    labels.push(label)
    m.cardActions.push(action)
end sub

sub onCardAction()
    a = m.cardActions[m.cardDlg.buttonSelected]
    closeDialog()
    it = m.cardItem
    id = toStr(it.id)
    if a = "open"
        openItem(it)
    else if a = "watched" or a = "unwatched"
        api("POST", "/api/items/" + id + "/played", { played: a = "watched" }, "onCardDone")
    else if a = "forget"
        api("DELETE", "/api/items/" + id + "/progress", invalid, "onCardDone")
    else if a = "favorite" or a = "unfavorite"
        api("PUT", "/api/items/" + id + "/favorite", { favorite: a = "favorite" }, "onCardDone")
    else if a = "show"
        m.showReq = api("GET", "/api/items/" + id, invalid, "onEpisodeForShow")
    end if
end sub

sub onCardDone(event as object)
    r = event.getData()
    if not r.ok then toast(r.error)
    api("GET", "/api/home", invalid, "onHome")
end sub

sub onEpisodeForShow(event as object)
    r = event.getData()
    if r.ok and r.data.ancestors <> invalid and r.data.ancestors.count() > 0 then navigate("push", { screen: "DetailsScreen", id: r.data.ancestors[0].id })
end sub

' The detail line sits right under the title, whether it takes one line or two.
sub placeHeroSub()
    titleH = m.heroTitle.boundingRect().height
    m.heroSub.translation = [100, 150 + titleH + 14]
    m.heroPlot.translation = [100, 150 + titleH + 60]
    ' A two-line title leaves room for one line of plot above the rows.
    if titleH > 90 then m.heroPlot.maxLines = 1 else m.heroPlot.maxLines = 2
end sub

' Home rows don't carry plots, so fetch the focused title's after a short pause.
sub showPlot(it as object)
    id = toStr(it.id)
    m.plotId = id
    text = toStr(it.overview)
    if text = "" and m.plots.doesExist(id) then text = m.plots[id]
    m.heroPlot.text = text
    if text = "" and not m.plots.doesExist(id)
        m.plotTimer.control = "stop"
        m.plotTimer.control = "start"
    end if
end sub

sub loadPlot()
    if m.plotId = "" then return
    m.plotReq = api("GET", "/api/items/" + m.plotId, invalid, "onPlot")
end sub

sub onPlot(event as object)
    r = event.getData()
    if not r.ok then return
    id = toStr(r.data.id)
    m.plots[id] = toStr(r.data.overview)
    if id = m.plotId then m.heroPlot.text = m.plots[id]
end sub
