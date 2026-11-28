sub init()
    m.status = m.top.findNode("status")
    try
        start()
    catch e
        startupError(e)
    end try
end sub

' Something went wrong before the first screen: say so on the TV (and in the debug console, port 8085).
sub startupError(e as object)
    msg = "Silo couldn't start: " + toStr(e.message)
    if e.number <> invalid then msg = msg + " (error " + toStr(e.number) + ")"
    print "[startup] "; msg
    if e.backtrace <> invalid then print e.backtrace
    m.status.text = msg + Chr(10) + Chr(10) + "Press Home and open Silo again. If this keeps happening, send this message to the developer."
    m.status.visible = true
end sub

' If no screen has appeared after a while, the server probably isn't answering: offer to change it.
sub onWatchdog()
    if m.stack.getChildCount() = 0
        print "[startup] no screen after 25 s"
        replaceWith("ServerScreen", { message: "The server didn't answer. Check the address, or that the server is running." })
    end if
end sub

sub start()
    m.top.backgroundColor = "0x121316FF"
    m.top.backgroundUri = ""
    m.stack = m.top.findNode("stack")
    m.audio = m.top.findNode("audio")
    m.toast = m.top.findNode("toast")
    m.toastText = m.top.findNode("toastText")
    m.toastTimer = m.top.findNode("toastTimer")
    m.toastTimer.observeField("fire", "hideToast")
    m.launchTimer = m.top.findNode("launchTimer")
    m.launchTimer.observeField("fire", "appLaunchComplete")
    ' Hard deadline: Roku allows 15 seconds, so signal by 10 even if no screen is up yet.
    m.launchDeadline = m.top.findNode("launchDeadline")
    m.launchDeadline.observeField("fire", "launchDeadlinePassed")
    m.launchDeadline.control = "start"

    server = regRead("server")
    token = regRead("token")
    if server = invalid then server = ""
    if token = invalid then token = ""
    print "[startup] Silo "; appVersion(); " server="; server; " signedIn="; token <> ""
    m.global.addFields({ server: server, token: token, me: {}, caps: "", deviceName: "Roku", version: appVersion() })
    m.global.addField("audio", "node", false)
    m.global.audio = m.audio
    m.global.addField("nav", "assocarray", true)
    m.global.caps = deviceCaps()
    m.global.deviceName = deviceName()
    print "[startup] caps "; m.global.caps
    m.watchdog = m.top.findNode("watchdog")
    m.watchdog.observeField("fire", "onWatchdog")
    m.watchdog.control = "start"
    m.global.observeField("nav", "onNav")
    m.audio.observeField("contentIndex", "onTrackChange")
    m.lastTrack = -1

    if server = ""
        replaceWith("ServerScreen", {})
    else if token = ""
        replaceWith("SignInScreen", {})
    else
        loadMe("start")
    end if
end sub

function appVersion() as string
    ai = CreateObject("roAppInfo")
    return ai.GetVersion()
end function

' ---------- screen stack ----------

function topScreen() as dynamic
    n = m.stack.getChildCount()
    if n = 0 then return invalid
    return m.stack.getChild(n - 1)
end function

sub push(name as string, args as object)
    print "[nav] open "; name
    m.status.visible = false
    launchBeacons(name)
    prev = topScreen()
    if prev <> invalid then prev.visible = false
    s = CreateObject("roSGNode", name)
    m.stack.appendChild(s)
    s.args = args
    s.visible = true
    s.restore = true
end sub

sub pop()
    if m.stack.getChildCount() <= 1 then return
    s = topScreen()
    m.stack.removeChild(s)
    prev = topScreen()
    prev.visible = true
    prev.restore = true
end sub

sub replaceWith(name as string, args as object)
    while m.stack.getChildCount() > 0
        m.stack.removeChildIndex(0)
    end while
    push(name, args)
end sub

' Screens ask for navigation by setting m.global.nav. Read the event's own value: several requests can queue up.
sub onNav(event as object)
    nav = event.getData()
    a = nav.action
    if a = "push"
        push(nav.screen, nav)
    else if a = "replace"
        replaceWith(nav.screen, nav)
    else if a = "pop"
        pop()
    else if a = "launchReady"
        appLaunchComplete()
    else if a = "toast"
        showToast(nav.text)
    else if a = "signedIn"
        regWrite("token", m.global.token)
        loadMe("signedIn")
    else if a = "profileChosen"
        regWrite("token", m.global.token)
        loadMe("profile")
    else if a = "signOut"
        stopMusic()
        m.global.token = ""
        m.global.me = {}
        regDelete("token")
        replaceWith("SignInScreen", { message: nav.message })
    else if a = "changeServer"
        stopMusic()
        m.global.token = ""
        regDelete("token")
        replaceWith("ServerScreen", {})
    else if a = "playMusic"
        playMusic(nav)
    else if a = "stopMusic"
        stopMusic()
    end if
end sub

' ---------- who is signed in ----------

sub loadMe(reason as string)
    m.meReason = reason
    api("GET", "/api/me", invalid, "onMe")
end sub

sub onMe(event as object)
    r = event.getData()
    print "[startup] /api/me -> "; r.status; " "; r.error
    if r.ok
        me_ = r.data
        ' Older servers don't send every field; fill in safe defaults.
        if me_.profileCount = invalid then me_.profileCount = 1
        if me_.prefs = invalid then me_.prefs = {}
        if me_.displayName = invalid then me_.displayName = toStr(me_.username)
        m.global.me = me_
        if m.meReason = "start" then api("GET", "/api/status", invalid, "onServerStatus")
        if num(me_.profileCount) > 1 and m.meReason <> "profile"
            replaceWith("ProfileScreen", {})
        else
            replaceWith("HomeScreen", {})
            openLaunchItem()
        end if
    else if r.status = 401
        m.global.token = ""
        regDelete("token")
        replaceWith("SignInScreen", { message: "Please sign in again." })
    else
        replaceWith("ServerScreen", { message: r.error })
    end if
end sub

' The TV app needs Silo 0.9 or newer on the server (TV sign-in, device playback, seek thumbnails).
sub onServerStatus(event as object)
    r = event.getData()
    if not r.ok or r.data = invalid then return
    v = toStr(r.data.version)
    parts = v.Split(".")
    major = 0
    minor = 0
    if parts.count() > 0 then major = Val(parts[0])
    if parts.count() > 1 then minor = Val(parts[1])
    print "[startup] server version "; v
    if major = 0 and minor < 9 then showToast("Your Silo server is version " + v + ". Update it to 0.9 or newer for everything to work.")
end sub

sub onLaunchArgs()
    if m.global.me <> invalid and m.global.me.id <> invalid then openLaunchItem()
end sub

' Deep link: launch with contentId=<item id> opens that title.
sub openLaunchItem()
    a = m.top.launchArgs
    if a = invalid or a.contentId = invalid or a.contentId = "" then return
    id = a.contentId
    m.top.launchArgs = {}
    mt = LCase(toStr(a.mediaType))
    if mt = "movie" or mt = "episode" or mt = "shortformvideo" or mt = "special" or mt = "tvspecial"
        push("PlayerScreen", { id: id, start: -1 })
    else
        push("DetailsScreen", { id: id })
    end if
end sub

' ---------- toasts ----------

' Roku certification measures launch time with AppLaunchComplete, fired once Home (or a deep-linked title
' or playback) is on screen ("launchReady"), with a timer fallback so a slow server can't leave it out.
' The server, sign-in and profile screens are dialogs that need the viewer: AppDialogInitiate fires when
' the first one shows, AppDialogComplete when the app moves on to Home, and that time is left out of the
' launch time, so the deadline waits while a dialog is up.
sub launchBeacons(name as string)
    if m.launchSignaled = true then return
    isDialog = (name = "ServerScreen" or name = "SignInScreen" or name = "ProfileScreen")
    if isDialog
        if m.inDialog <> true
            m.inDialog = true
            m.launchPending = false
            m.launchTimer.control = "stop"
            m.launchDeadline.control = "stop"
            m.top.signalBeacon("AppDialogInitiate")
            print "[startup] AppDialogInitiate "; name
        end if
        return
    end if
    if m.inDialog = true
        m.inDialog = false
        m.top.signalBeacon("AppDialogComplete")
        print "[startup] AppDialogComplete"
        m.launchDeadline.control = "start"
    end if
    if m.launchPending = true then return
    m.launchPending = true
    m.launchTimer.duration = 6
    m.launchTimer.control = "start"
end sub

sub launchDeadlinePassed()
    if m.inDialog = true then return
    m.launchPending = true
    appLaunchComplete()
end sub

sub appLaunchComplete()
    if m.launchSignaled = true or m.launchPending <> true or m.inDialog = true then return
    m.launchSignaled = true
    m.launchTimer.control = "stop"
    m.launchDeadline.control = "stop"
    m.top.signalBeacon("AppLaunchComplete")
    print "[startup] AppLaunchComplete"
end sub

sub showToast(text as string)
    m.toastText.text = text
    m.toast.visible = true
    m.toastTimer.control = "stop"
    m.toastTimer.control = "start"
end sub

sub hideToast()
    m.toast.visible = false
end sub

' ---------- music: one Audio node for the whole app, so songs keep playing while you browse ----------

sub playMusic(nav as object)
    m.musicNav = nav
    api("GET", "/api/items/" + toStr(nav.id) + "/tracks", invalid, "onTracks")
end sub

sub onTracks(event as object)
    r = event.getData()
    if not r.ok
        showToast(r.error)
        return
    end if
    tracks = r.data
    if tracks = invalid or tracks.count() = 0
        showToast("Nothing to play")
        return
    end if
    nav = m.musicNav
    if nav.shuffle = true then tracks = shuffled(tracks)
    startIndex = 0
    if nav.startId <> invalid
        for i = 0 to tracks.count() - 1
            if toStr(tracks[i].id) = toStr(nav.startId) then startIndex = i
        end for
    end if
    caps = m.global.caps
    playlist = CreateObject("roSGNode", "ContentNode")
    for each t in tracks
        c = playlist.createChild("ContentNode")
        c.title = toStr(t.title)
        c.addFields({ artist: toStr(t.artist), album: toStr(t.album), itemId: toStr(t.id), duration: num(t.duration) })
        c.hdPosterUrl = imageUrl(t.albumId, "poster", 600)
        fmt = trackFormat(t, caps)
        base = m.global.server + "/api/items/" + toStr(t.id)
        if fmt = ""
            c.url = base + "/transcode?api_key=" + m.global.token
            c.streamFormat = "mp3"
        else
            c.url = base + "/stream?api_key=" + m.global.token
            c.streamFormat = fmt
        end if
        c.length = Int(num(t.duration))
    end for
    m.audio.control = "stop"
    m.audio.content = playlist
    m.audio.contentIsPlaylist = true
    m.audio.control = "play"
    if startIndex > 0
        m.audio.nextContentIndex = startIndex
        m.audio.control = "skipcontent"
    end if
    m.lastTrack = startIndex
    if not (topScreen() <> invalid and topScreen().subtype() = "NowPlayingScreen") then push("NowPlayingScreen", {})
end sub

' Roku stream format for a song it can play as it is, or "" when the server should convert it to MP3.
function trackFormat(t as object, caps as string) as string
    codec = LCase(toStr(t.audioCodec))
    if codec = "" then return ""
    if Instr(1, caps, "audioCodecs=") = 0 then return ""
    list = Mid(caps, Instr(1, caps, "audioCodecs=") + 12)
    amp = Instr(1, list, "&")
    if amp > 0 then list = Left(list, amp - 1)
    if Instr(1, "," + list + ",", "," + codec + ",") = 0 then return ""
    cont = LCase(toStr(t.container))
    if codec = "mp3" then return "mp3"
    if codec = "flac" and Instr(1, cont, "flac") > 0 then return "flac"
    if (codec = "aac" or codec = "alac") and Instr(1, cont, "mp4") > 0 then return "mp4"
    return ""
end function

function shuffled(list as object) as object
    out = []
    for each x in list
        out.push(x)
    end for
    for i = out.count() - 1 to 1 step -1
        j = Rnd(i + 1) - 1
        tmp = out[i]
        out[i] = out[j]
        out[j] = tmp
    end for
    return out
end function

' Mark the song that just ended as played.
sub onTrackChange()
    idx = m.audio.contentIndex
    if m.lastTrack >= 0 and m.lastTrack <> idx and m.audio.content <> invalid
        prev = m.audio.content.getChild(m.lastTrack)
        if prev <> invalid then api("POST", "/api/items/" + prev.itemId + "/progress", { position: prev.duration }, "ignore")
    end if
    m.lastTrack = idx
end sub

sub stopMusic()
    m.audio.control = "stop"
    m.audio.content = invalid
    m.lastTrack = -1
end sub

' Low on memory: drop hidden screens deep in the stack, keeping the bottom one (usually Home)
' and the one right under the current screen so Back still works.
sub onMemoryWarning()
    n = m.stack.getChildCount()
    while n > 3
        m.stack.removeChildIndex(1)
        n = m.stack.getChildCount()
    end while
end sub

sub onExitChoice()
    d = m.top.dialog
    choice = d.buttonSelected
    d.close = true
    if choice = 0
        stopMusic()
        m.top.exitApp = true
    end if
end sub

sub ignore(event as object)
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if key = "back" and m.stack.getChildCount() > 1
        pop()
        return true
    end if
    if key = "back" and topScreen() <> invalid and topScreen().subtype() = "HomeScreen"
        d = CreateObject("roSGNode", "StandardMessageDialog")
        d.title = "Exit Silo?"
        d.buttons = ["Exit", "Cancel"]
        d.observeField("buttonSelected", "onExitChoice")
        m.top.dialog = d
        return true
    end if
    if key = "play" and m.audio.content <> invalid
        if m.audio.state = "playing" then m.audio.control = "pause" else m.audio.control = "resume"
        return true
    end if
    return false
end function
