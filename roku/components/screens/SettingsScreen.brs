sub init()
    m.list = m.top.findNode("list")
    m.info = m.top.findNode("info")
    m.list.observeField("itemSelected", "onPick")
end sub

sub onRestore()
    prof = m.global.me
    ' Sign out stays first so it is always in the same place (Roku's sign-out test script relies on it).
    m.items = [["Sign out of this TV", "signout"]]
    if num(prof.profileCount) > 1 then m.items.push(["Switch profile", "profiles"])
    direct = "On"
    if regRead("directPlay") = "off" then direct = "Off"
    m.items.push(["Direct play: " + direct, "direct"])
    m.items.push(["Change server", "server"])
    root = CreateObject("roSGNode", "ContentNode")
    for each i in m.items
        c = root.createChild("ContentNode")
        c.title = i[0]
    end for
    m.list.content = root
    who = toStr(prof.displayName)
    if prof.isProfile = true then who = who + " (profile)"
    if prof.kid = true then who = who + ", kids limits on"
    nl = Chr(10)
    m.info.text = "Signed in as: " + who + nl + "Server: " + m.global.server + nl + "This TV: " + m.global.deviceName + nl + "App version: " + m.global.version + nl + nl + "Direct play sends files the TV can decode straight to it, with instant seeking. Turn it off if videos stutter on Wi-Fi; Silo then converts them to an adaptive stream." + nl + nl + "Manage the TVs signed in to your account in Silo on the web, under Account > TVs and devices. Audio and subtitle languages follow the profile's playback settings there too."
    m.list.setFocus(true)
end sub

sub onRestoreKeepFocus()
    f = m.list.itemFocused
    onRestore()
    if f >= 0 then m.list.jumpToItem = f
end sub

sub onPick()
    a = m.items[m.list.itemSelected][1]
    if a = "direct"
        if regRead("directPlay") = "off" then regDelete("directPlay") else regWrite("directPlay", "off")
        if regRead("directPlay") = "off" then toast("Videos will stream through the server (smoother on weak Wi-Fi)") else toast("Videos the TV can play will play directly")
        onRestoreKeepFocus()
    else if a = "profiles"
        navigate("replace", { screen: "ProfileScreen" })
    else if a = "signout"
        m.dlg = messageDialog("Sign out of this TV?", ["You'll need to sign in again to use Silo here."], ["Sign out", "Cancel"], "onSignOut")
    else if a = "server"
        m.dlg = messageDialog("Change server?", ["This signs the TV out of " + m.global.server + "."], ["Change server", "Cancel"], "onServer")
    end if
end sub

sub onSignOut()
    i = m.dlg.buttonSelected
    closeDialog()
    if i = 0 then api("POST", "/api/logout", {}, "onLoggedOut")
end sub

sub onLoggedOut(event as object)
    navigate("signOut")
end sub

sub onServer()
    i = m.dlg.buttonSelected
    closeDialog()
    if i = 0 then api("POST", "/api/logout", {}, "onLoggedOutServer")
end sub

sub onLoggedOutServer(event as object)
    navigate("changeServer")
end sub
