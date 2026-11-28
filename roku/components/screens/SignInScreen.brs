sub init()
    m.buttons = m.top.findNode("buttons")
    m.codeBox = m.top.findNode("codeBox")
    m.code = m.top.findNode("code")
    m.howto = m.top.findNode("howto")
    m.codeNote = m.top.findNode("codeNote")
    m.err = m.top.findNode("error")
    m.poll = m.top.findNode("poll")
    m.top.findNode("server").text = "Server: " + m.global.server
    #if STORE
        ' Channel Store rule 2.2: sign-in must happen on the TV, so store builds have no code linking.
        m.buttons.buttons = ["Sign in", "Change server"]
        m.storeBuild = true
    #else
        m.buttons.buttons = ["Sign in with password", "Get a new code", "Change server"]
        m.storeBuild = false
    #end if
    m.buttons.observeField("buttonSelected", "onButton")
    m.poll.observeField("fire", "onPoll")
    m.pair = invalid
    m.top.observeField("visible", "onVisible")
    if not m.storeBuild then requestCode()
end sub

sub onRestore()
    if m.top.args <> invalid and m.top.args.message <> invalid then m.err.text = m.top.args.message
    m.buttons.setFocus(true)
end sub

sub onVisible()
    if not m.top.visible then m.poll.control = "stop"
end sub

sub onButton()
    i = m.buttons.buttonSelected
    if i = 0
        requestEmail()
    else if i = 1 and not m.storeBuild
        requestCode()
    else
        m.poll.control = "stop"
        navigate("changeServer")
    end if
end sub

' ---------- link with a code ----------

sub requestCode()
    m.poll.control = "stop"
    api("POST", "/api/devices/pair", { device: m.global.deviceName }, "onCode")
end sub

sub onCode(event as object)
    r = event.getData()
    if not r.ok
        ' Older servers have no codes; password sign-in still works.
        m.codeBox.visible = false
        m.err.text = "Sign in with your username and password. (" + r.error + ")"
        return
    end if
    m.pair = r.data
    m.codeBox.visible = true
    m.code.text = r.data.code
    m.howto.text = "On your phone or computer, open " + m.global.server + "/#/link (or Account > Enter a TV code in Silo) and type this code:"
    m.codeNote.text = "Waiting for you to enter the code... It works for 10 minutes."
    m.poll.duration = r.data.interval
    m.poll.control = "start"
end sub

sub onPoll()
    if m.pair = invalid or m.polling = true then return
    m.polling = true
    api("POST", "/api/devices/pair/poll", { code: m.pair.code, secret: m.pair.secret }, "onPollResult")
end sub

sub onPollResult(event as object)
    m.polling = false
    r = event.getData()
    if r.ok and r.data.status = "linked"
        m.poll.control = "stop"
        m.global.token = r.data.token
        navigate("signedIn")
    else if r.status = 404
        requestCode()
    end if
end sub

' ---------- username and password ----------

' Roku asks the person whether to share their Roku account email (Request for Information, required for
' sign-in apps). If they agree it fills in the username, which they can still change.
sub requestEmail()
    if m.store = invalid
        m.store = CreateObject("roSGNode", "ChannelStore")
        m.top.appendChild(m.store)
        m.store.observeField("userData", "onUserData")
    end if
    m.store.requestedUserData = "email"
    if m.store.hasField("requestedUserDataInfo") then m.store.requestedUserDataInfo = { context: "signin" }
    m.store.command = "getUserData"
end sub

sub onUserData()
    email = ""
    d = m.store.userData
    if d <> invalid and d.email <> invalid then email = toStr(d.email)
    m.email = email
    ' The box starts empty; the shared Roku email is offered as its own button.
    extra = []
    if email <> "" then extra = ["Use " + email]
    m.dlg = keyboardDialog("Username", "", "onUser", false, ["Your Silo username (or the email your account uses)."], extra)
end sub

sub onUser()
    i = m.dlg.buttonSelected
    okIndex = m.dlg.buttons.count() - 1
    if i = okIndex
        m.username = m.dlg.text.Trim()
    else
        m.username = m.email
    end if
    closeDialog()
    if m.username = "" then return
    m.dlg = keyboardDialog("Password for " + m.username, "", "onPassword", true)
end sub

sub onPassword()
    if m.dlg.buttonSelected <> 0
        closeDialog()
        return
    end if
    pw = m.dlg.text
    closeDialog()
    m.err.text = "Signing in..."
    api("POST", "/api/login", { username: m.username, password: pw, device: m.global.deviceName }, "onLogin")
end sub

sub onLogin(event as object)
    r = event.getData()
    if not r.ok
        m.err.text = r.error
        return
    end if
    m.err.text = ""
    m.poll.control = "stop"
    m.global.token = r.data.token
    navigate("signedIn")
end sub
