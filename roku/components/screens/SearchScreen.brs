sub init()
    m.keyboard = m.top.findNode("keyboard")
    m.grid = m.top.findNode("grid")
    m.status = m.top.findNode("status")
    m.debounce = m.top.findNode("debounce")
    m.keyboard.observeField("text", "onText")
    m.debounce.observeField("fire", "doSearch")
    m.grid.observeField("itemSelected", "onSelect")
    m.results = []
end sub

sub onRestore()
    if m.results.count() > 0 and m.focusGrid = true then m.grid.setFocus(true) else m.keyboard.setFocus(true)
end sub

sub onText()
    m.debounce.control = "stop"
    m.debounce.control = "start"
end sub

sub doSearch()
    term = m.keyboard.text.Trim()
    if term = ""
        m.grid.content = CreateObject("roSGNode", "ContentNode")
        m.results = []
        m.status.text = "Type to search movies, shows, episodes and music."
        return
    end if
    m.status.text = "Searching..."
    m.req = api("GET", "/api/search?q=" + m.keyboard.text.Trim().EncodeUriComponent(), invalid, "onResults")
end sub

sub onResults(event as object)
    if not event.getRoSGNode().isSameNode(m.req) then return
    r = event.getData()
    if not r.ok
        m.status.text = r.error
        return
    end if
    m.results = r.data.results
    root = CreateObject("roSGNode", "ContentNode")
    for each it in m.results
        root.appendChild(cardNode(it, "small"))
    end for
    m.grid.content = root
    n = m.results.count()
    if n = 0
        m.status.text = "No results for " + Chr(34) + m.keyboard.text.Trim() + Chr(34)
    else if n = 1
        m.status.text = "1 result. Press RIGHT to see it."
    else
        m.status.text = n.ToStr() + " results. Press RIGHT to see them."
    end if
end sub

sub onSelect()
    it = m.results[m.grid.itemSelected]
    if it <> invalid then openItem(it)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "right" and m.keyboard.isInFocusChain() and m.results.count() > 0
        m.focusGrid = true
        m.grid.setFocus(true)
        return true
    else if key = "left" and m.grid.isInFocusChain()
        m.focusGrid = false
        m.keyboard.setFocus(true)
        return true
    end if
    return false
end function
