sub init()
    m.rows = m.top.findNode("rows")
    m.backdrop = m.top.findNode("backdrop")
    m.heroTitle = m.top.findNode("heroTitle")
    m.heroSub = m.top.findNode("heroSub")
    m.empty = m.top.findNode("empty")
    m.rows.rowLabelFont = makeFont("font:MediumSystemFontFile", 30)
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
    menu.appendChild(menuNode("Search", "search"))
    if m.global.me.profileCount > 1 then menu.appendChild(menuNode("Switch profile", "profiles"))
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
    else if hasMedia and root.getChildCount() > 1
        m.rows.jumpToRowItem = [1, 0]
    end if
    m.loaded = true
end sub

sub addRow(sizes as object, heights as object, shape as string, kind as string)
    s = sizeFor(shape)
    sizes.push(s)
    extra = 60
    if shape = "menu" then extra = 0
    heights.push(s[1] + extra + 30)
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
        m.heroTitle.text = c.title
        m.heroSub.text = ""
        if c.action = "library" then m.heroSub.text = "Browse everything in " + c.title
        if c.action = "search" then m.heroSub.text = "Find movies, shows, episodes and music"
        if c.action = "profiles" then m.heroSub.text = "Change who's watching"
        if c.action = "settings" then m.heroSub.text = "Server, sign out and app info"
        return
    end if
    it = c.item
    m.heroTitle.text = c.title
    m.heroSub.text = heroLine(it)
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
    if it.position <> invalid and it.position > 0 and it.duration <> invalid and it.duration > 0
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
        end if
    else if kind = "resume"
        navigate("push", { screen: "PlayerScreen", id: c.item.id, start: num(c.item.position) })
    else
        openItem(c.item)
    end if
end sub
