sub init()
    m.buttons = m.top.findNode("buttons")
    m.current = m.top.findNode("current")
    m.err = m.top.findNode("error")
    m.buttons.observeField("buttonSelected", "onButton")
    m.address = m.global.server
    if m.address = "" then m.address = regRead("lastServer")
    if m.address = invalid then m.address = ""
    render()
end sub

sub onRestore()
    if m.top.args <> invalid and m.top.args.message <> invalid then m.err.text = m.top.args.message
    m.buttons.setFocus(true)
end sub

sub render()
    if m.address <> ""
        m.current.text = m.address
        m.buttons.buttons = ["Connect", "Enter a different address"]
    else
        m.current.text = ""
        m.buttons.buttons = ["Enter server address"]
    end if
end sub

sub onButton()
    i = m.buttons.buttonSelected
    if m.address <> "" and i = 0
        check(m.address)
    else
        m.dlg = keyboardDialog("Silo server address", m.address, "onAddress", false, ["For example 192.168.1.20:8096 or https://silo.example.com"])
    end if
end sub

sub onAddress()
    d = m.dlg
    if d.buttonSelected = 0
        addr = normalizeServer(d.text)
        closeDialog()
        if addr <> ""
            m.address = addr
            render()
            check(addr)
        end if
    else
        closeDialog()
    end if
end sub

sub check(addr as string)
    m.err.text = "Connecting..."
    m.err.color = "0x9CA3AFFF"
    t = CreateObject("roSGNode", "ApiTask")
    t.url = addr + "/api/status"
    t.timeoutSeconds = 8
    t.observeField("response", "onStatus")
    t.control = "RUN"
    m.statusTask = t
end sub

sub onStatus(event as object)
    r = event.getData()
    m.err.color = "0xF87171FF"
    if not r.ok or r.data = invalid or r.data.name <> "Silo"
        if r.ok then m.err.text = "That address answered, but it isn't a Silo server." else m.err.text = "Couldn't connect: " + r.error + ". Check the address and that the TV is on the same network."
        return
    end if
    if r.data.setupRequired = true
        m.err.text = "This server isn't set up yet. Open it in a browser first and create the admin account."
        return
    end if
    m.err.text = ""
    m.global.server = m.address
    regWrite("server", m.address)
    regWrite("lastServer", m.address)
    pairing = r.data.pairing = true
    navigate("replace", { screen: "SignInScreen", pairing: pairing })
end sub
