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
    memory = watchMemory(port)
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
        else if t = "roAppMemoryNotificationEvent"
            ' This app is close to its memory limit: let the scene free hidden screens.
            print "[memory] app warning: "; memory.monitor.GetMemoryLimitPercent(); "% of limit used, "; memory.monitor.GetChannelAvailableMemory(); " KB left"
            scene.memoryWarning = true
        else if t = "roDeviceInfoEvent"
            info = msg.GetInfo()
            if info <> invalid and info.generalMemoryLevel <> invalid
                print "[memory] device memory level: "; info.generalMemoryLevel
                if info.generalMemoryLevel = "low" or info.generalMemoryLevel = "critical" then scene.memoryWarning = true
            end if
        end if
    end while
end sub

' Ask Roku to tell us when memory runs low (the app's own limit and the device's).
function watchMemory(port as object) as object
    out = { monitor: invalid, device: invalid }
    mon = CreateObject("roAppMemoryMonitor")
    if mon <> invalid
        mon.SetMessagePort(port)
        if FindMemberFunction(mon, "EnableMemoryWarningEvent") <> invalid then mon.EnableMemoryWarningEvent(true)
        if FindMemberFunction(mon, "GetChannelMemoryLimit") <> invalid then print "[memory] limit: "; mon.GetChannelMemoryLimit()
        out.monitor = mon
    end if
    di = CreateObject("roDeviceInfo")
    di.SetMessagePort(port)
    if FindMemberFunction(di, "EnableLowGeneralMemoryEvent") <> invalid then di.EnableLowGeneralMemoryEvent(true)
    out.device = di
    return out
end function
