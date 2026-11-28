sub init()
    m.grid = m.top.findNode("grid")
    m.err = m.top.findNode("error")
    m.grid.observeField("itemSelected", "onSelect")
    api("GET", "/api/profiles", invalid, "onProfiles")
end sub

sub onRestore()
    m.grid.setFocus(true)
end sub

sub onProfiles(event as object)
    r = event.getData()
    if not r.ok
        m.err.text = r.error
        return
    end if
    m.profiles = r.data.profiles
    root = CreateObject("roSGNode", "ContentNode")
    colors = ["0x4F8DF5FF", "0xE0598BFF", "0x34B27BFF", "0xF2A93BFF", "0x9B6CF0FF", "0x22B8CFFF", "0xEF6B4AFF", "0x8A94A6FF"]
    current = 0
    for i = 0 to m.profiles.count() - 1
        p = m.profiles[i]
        c = root.createChild("ContentNode")
        c.title = toStr(p.name)
        color = colors[i mod colors.count()]
        if p.color <> invalid and Len(p.color) = 7 then color = "0x" + UCase(Mid(p.color, 2)) + "FF"
        note = ""
        if p.kid = true then note = "Kids"
        if p.hasPin = true and not p.current then note = note + "  (PIN)"
        c.addFields({ color: color, subtitle: note.Trim() })
        if p.current = true then current = i
    end for
    ' Center the row.
    n = m.profiles.count()
    m.grid.numColumns = n
    m.grid.translation = [Int((1920 - (n * 220 + (n - 1) * 80)) / 2), 420]
    m.grid.content = root
    m.grid.jumpToItem = current
    m.grid.setFocus(true)
end sub

sub onSelect()
    p = m.profiles[m.grid.itemSelected]
    m.chosen = p
    if p.current = true
        navigate("profileChosen")
    else if p.hasPin = true
        d = CreateObject("roSGNode", "StandardPinPadDialog")
        d.title = "Enter the PIN for " + toStr(p.name)
        d.buttons = ["OK", "Cancel"]
        if d.textEditBox <> invalid then d.textEditBox.maxTextLength = 4
        d.observeField("buttonSelected", "onPin")
        m.pinDlg = d
        showDialog(d)
    else
        choose("")
    end if
end sub

sub onPin()
    d = m.pinDlg
    pin = d.pin
    closeDialog()
    if d.buttonSelected = 0 then choose(pin)
end sub

sub choose(pin as string)
    m.err.text = ""
    api("POST", "/api/profiles/" + toStr(m.chosen.id) + "/select", { pin: pin }, "onChosen")
end sub

sub onChosen(event as object)
    r = event.getData()
    if not r.ok
        m.err.text = r.error
        return
    end if
    m.global.token = r.data.token
    navigate("profileChosen")
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if press and key = "options"
        messageDialog("Sign out of this TV?", ["You'll need to sign in again to use Silo here."], ["Sign out", "Cancel"], "onSignOutChoice")
        return true
    end if
    return false
end function

sub onSignOutChoice()
    d = m.top.getScene().dialog
    choice = d.buttonSelected
    closeDialog()
    if choice = 0
        api("POST", "/api/logout", {}, "onLoggedOut")
    end if
end sub

sub onLoggedOut(event as object)
    navigate("signOut")
end sub
