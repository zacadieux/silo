sub init()
    m.grid = m.top.findNode("grid")
    m.title = m.top.findNode("title")
    m.info = m.top.findNode("info")
    m.empty = m.top.findNode("empty")
    m.grid.observeField("itemFocused", "onFocus")
    m.grid.observeField("itemSelected", "onSelect")
    m.sorts = [["title", "A to Z"], ["added", "Recently added"], ["year", "Newest first"], ["rating", "Top rated"], ["random", "Shuffle"]]
    m.sortIndex = 0
    m.view = ""
    m.filter = ""
    m.started = false
    m.top.observeField("args", "onArgs")
end sub

sub onArgs()
    m.lib = m.top.args.library
    m.title.text = m.lib.name
    if m.lib.type = "music" then m.view = "artist" else m.view = ""
    layout()
    reload()
end sub

sub onRestore()
    m.grid.setFocus(true)
    ' Coming back from a title: refresh watched marks without losing the place.
    if m.started and m.root <> invalid then refreshVisible()
    m.started = true
end sub

function gridShape() as string
    if m.lib.type = "music" then return "square"
    return "portrait"
end function

sub layout()
    if gridShape() = "square"
        m.grid.numColumns = 6
        m.grid.itemSize = [280, 360]
        m.grid.itemSpacing = [24, 30]
    else
        m.grid.numColumns = 7
        m.grid.itemSize = [240, 432]
        m.grid.itemSpacing = [22, 16]
    end if
end sub

sub reload()
    m.root = CreateObject("roSGNode", "ContentNode")
    m.total = -1
    m.loading = false
    m.grid.content = m.root
    loadMore()
    updateInfo()
end sub

sub updateInfo()
    what = ""
    if m.lib.type = "music"
        if m.view = "album" then what = "Albums" else what = "Artists"
        what = what + "  ·  "
    end if
    count = ""
    if m.total = 1 then count = "1 title  ·  "
    if m.total > 1 or m.total = 0 then count = m.total.ToStr() + " titles  ·  "
    shown = ""
    if m.filter = "unwatched" then shown = "Unwatched only  ·  "
    if m.filter = "favorites" then shown = "Favorites only  ·  "
    m.info.text = what + count + shown + "Sorted: " + m.sorts[m.sortIndex][1] + "  ·  Press * for options"
end sub

function query(offset as integer, limit as integer) as string
    q = "/api/libraries/" + toStr(m.lib.id) + "/items?limit=" + limit.ToStr() + "&offset=" + offset.ToStr() + "&sort=" + m.sorts[m.sortIndex][0]
    if m.view <> "" then q = q + "&type=" + m.view
    if m.filter = "unwatched" then q = q + "&watched=unwatched"
    if m.filter = "favorites" then q = q + "&favorites=1"
    return q
end function

sub loadMore()
    if m.loading then return
    loaded = m.root.getChildCount()
    if m.total >= 0 and loaded >= m.total then return
    m.loading = true
    m.req = api("GET", query(loaded, 120), invalid, "onPage")
end sub

sub onPage(event as object)
    if not event.getRoSGNode().isSameNode(m.req) then return
    m.loading = false
    r = event.getData()
    if not r.ok
        toast(r.error)
        return
    end if
    m.total = Int(num(r.data.total))
    sh = gridShape()
    for each it in r.data.items
        m.root.appendChild(cardNode(it, sh))
    end for
    m.empty.visible = m.total = 0
    if m.filter <> "" then m.empty.text = "Nothing matches. Press * to change the filter." else m.empty.text = "Nothing in this library yet."
    updateInfo()
end sub

' Reload the page around the focused card so progress bars and watched marks are current.
sub refreshVisible()
    f = m.grid.itemFocused
    if f < 0 then return
    start = f - 30
    if start < 0 then start = 0
    m.refreshStart = start
    m.refreshReq = api("GET", query(start, 60), invalid, "onRefresh")
end sub

sub onRefresh(event as object)
    if not event.getRoSGNode().isSameNode(m.refreshReq) then return
    r = event.getData()
    if not r.ok then return
    sh = gridShape()
    i = m.refreshStart
    for each it in r.data.items
        old = m.root.getChild(i)
        if old <> invalid and old.id = toStr(it.id)
            fresh = cardNode(it, sh)
            old.progress = fresh.progress
            old.played = fresh.played
            old.unplayed = fresh.unplayed
            old.item = it
        end if
        i = i + 1
    end for
end sub

sub onFocus()
    f = m.grid.itemFocused
    if f >= m.root.getChildCount() - 40 then loadMore()
end sub

sub onSelect()
    c = m.root.getChild(m.grid.itemSelected)
    if c <> invalid then openItem(c.item)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "options"
        buttons = []
        for each s in m.sorts
            buttons.push("Sort: " + s[1])
        end for
        m.optExtra = []
        if m.lib.type = "music"
            if m.view = "album" then buttons.push("Show artists") else buttons.push("Show albums")
            m.optExtra.push("view")
        else
            if m.filter = "unwatched" then buttons.push("Show watched too") else buttons.push("Unwatched only")
            m.optExtra.push("unwatched")
        end if
        if m.filter = "favorites" then buttons.push("Show all, not just favorites") else buttons.push("Favorites only")
        m.optExtra.push("favorites")
        m.optDlg = messageDialog(m.lib.name, ["Choose how to list this library."], buttons, "onOption")
        return true
    end if
    return false
end function

sub onOption()
    i = m.optDlg.buttonSelected
    closeDialog()
    if i < m.sorts.count()
        m.sortIndex = i
    else
        extra = m.optExtra[i - m.sorts.count()]
        if extra = "view"
            if m.view = "album" then m.view = "artist" else m.view = "album"
        else if extra = "unwatched"
            if m.filter = "unwatched" then m.filter = "" else m.filter = "unwatched"
        else if extra = "favorites"
            if m.filter = "favorites" then m.filter = "" else m.filter = "favorites"
        end if
    end if
    reload()
    m.grid.jumpToItem = 0
end sub
