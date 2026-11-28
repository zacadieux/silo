' Silo for Roku: entry point. Everything else lives in SceneGraph components.
sub Main(args as dynamic)
    screen = CreateObject("roSGScreen")
    port = CreateObject("roMessagePort")
    screen.setMessagePort(port)
    scene = screen.CreateScene("MainScene")
    screen.show()
    scene.observeField("exitApp", port)
    if args <> invalid and args.contentId <> invalid then scene.launchArgs = args
    input = CreateObject("roInput")
    input.setMessagePort(port)
    while true
        msg = wait(0, port)
        t = type(msg)
        if t = "roSGScreenEvent"
            if msg.isScreenClosed() then return
        else if t = "roSGNodeEvent"
            if msg.getField() = "exitApp" then return
        else if t = "roInputEvent"
            info = msg.getInfo()
            if info <> invalid and info.contentId <> invalid then scene.launchArgs = info
        end if
    end while
end sub
