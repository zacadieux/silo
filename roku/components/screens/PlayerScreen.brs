sub init()
    m.video = m.top.findNode("video")
    ' Silo's amber on the seek and loading bars instead of the system purple.
    if m.video.trickPlayBar <> invalid then m.video.trickPlayBar.filledBarBlendColor = "0xF2A93BFF"
    if m.video.bufferingBar <> invalid then m.video.bufferingBar.filledBarBlendColor = "0xF2A93BFF"
    if m.video.retrievingBar <> invalid then m.video.retrievingBar.filledBarBlendColor = "0xF2A93BFF"
    m.loading = m.top.findNode("loading")
    m.skip = m.top.findNode("skip")
    m.skipText = m.top.findNode("skipText")
    m.menu = m.top.findNode("menu")
    m.menuList = m.top.findNode("menuList")
    m.upNext = m.top.findNode("upNext")
    m.nextButtons = m.top.findNode("nextButtons")
    m.reportTimer = m.top.findNode("report")
    m.countdown = m.top.findNode("countdown")
    m.video.observeField("state", "onState")
    m.video.observeField("position", "onPosition")
    m.reportTimer.observeField("fire", "onReportTimer")
    m.countdown.observeField("fire", "onTick")
    m.menuList.observeField("itemSelected", "onMenuPick")
    m.nextButtons.observeField("buttonSelected", "onNextButton")
    m.nextButtons.buttons = ["Play now", "Back"]
    m.top.observeField("args", "onArgs")
    m.chapters = []
    m.exiting = false
end sub

sub onRestore()
    if m.upNext.visible then m.nextButtons.setFocus(true) else m.video.setFocus(true)
end sub

sub onArgs()
    navigate("stopMusic")
    start(m.top.args.id, num(m.top.args.start))
end sub

' ---------- starting playback ----------

sub start(id as dynamic, startAt as float)
    m.exiting = false
    m.id = toStr(id)
    m.startAt = startAt
    m.item = invalid
    m.pb = invalid
    m.triedHls = false
    m.finished = false
    m.lastReport = -1
    m.skipChapter = invalid
    m.upNext.visible = false
    m.skip.visible = false
    m.loading.visible = true
    m.session = newSession()
    api("GET", "/api/items/" + m.id, invalid, "onItem")
    api("GET", "/api/items/" + m.id + "/chapters", invalid, "onChapters")
end sub

function newSession() as string
    return "roku" + Rnd(1000000000).ToStr() + Rnd(1000000).ToStr()
end function

sub onItem(event as object)
    r = event.getData()
    if not r.ok
        fail(r.error)
        return
    end if
    it = r.data
    m.item = it
    if m.startAt < 0
        m.startAt = 0
        if num(it.position) > 30 and it.played <> true then m.startAt = num(it.position)
    end if
    picked = pickTracks(it, m.global.me.prefs)
    m.audioIndex = picked.audio
    m.sub = picked.sub
    requestPlayback("auto")
end sub

sub onChapters(event as object)
    r = event.getData()
    ' The server answers { chapters: [...] }.
    if r.ok and r.data <> invalid and r.data.chapters <> invalid then m.chapters = r.data.chapters else m.chapters = []
end sub

sub requestPlayback(mode as string)
    ' Settings > Direct play: Off sends everything through the server's adaptive stream (helps on weak Wi-Fi).
    if mode = "auto" and regRead("directPlay") = "off" then mode = "hls"
    q = m.global.caps + "&s=" + m.session + "&audio=" + m.audioIndex.ToStr() + "&mode=" + mode
    if m.sub <> invalid and m.sub.kind = "burn" then q = q + "&burn=" + toStr(m.sub.index)
    m.pbReq = api("GET", "/api/items/" + m.id + "/playback?" + q, invalid, "onPlayback")
end sub

sub onPlayback(event as object)
    if not event.getRoSGNode().isSameNode(m.pbReq) then return
    r = event.getData()
    if not r.ok
        fail(r.error)
        return
    end if
    pb = r.data
    m.pb = pb
    it = m.item
    c = CreateObject("roSGNode", "ContentNode")
    c.url = absUrl(pb.url)
    if pb.method = "hls"
        c.streamFormat = "hls"
    else if pb.container = "mkv"
        c.streamFormat = "mkv"
    else
        c.streamFormat = "mp4"
    end if
    if it.type = "episode"
        c.title = toStr(it.seriesTitle) + "  " + epCode(it) + "  " + toStr(it.title)
    else
        c.title = toStr(it.title)
    end if
    c.playStart = m.startAt
    c.length = Int(num(it.duration))
    c.hdPosterUrl = imageUrl(it.id, "poster", 400, it.artv)

    ' Text subtitles are loaded alongside the video as WebVTT. Picture subtitles are drawn in by the server.
    tracks = []
    m.subUrls = {}
    if it.subtitles <> invalid
        for each s in it.subtitles
            if s.kind <> "burn"
                url = m.global.server + "/api/items/" + m.id + "/subtitles/" + s.kind + "/" + toStr(s.index) + ".vtt?" + pb.sig
                tracks.push({ Language: toStr(s.language), TrackName: url, Description: subLabel(s) })
                m.subUrls[s.kind + toStr(s.index)] = url
            end if
        end for
    end if
    c.subtitleTracks = tracks
    ' Seek-bar thumbnails (BIF), made by the server the first time a title plays on a TV.
    if num(it.duration) > 60
        bif = m.global.server + "/api/items/" + m.id + "/trickplay.bif?" + pb.sig
        c.SDBifUrl = bif
        c.HDBifUrl = bif
        c.FHDBifUrl = bif
    end if

    m.video.content = c
    applySubtitle(false)
    m.video.control = "play"
    m.video.setFocus(true)
end sub

' Pick the profile's subtitle track. Whether captions show follows the TV's caption setting (Roku rule 4.8),
' except when someone picks subtitles in the menu, which turns captions on or off like Roku's own menu does.
sub applySubtitle(chosen as boolean)
    s = m.sub
    if s <> invalid and s.kind <> "burn"
        url = m.subUrls[s.kind + toStr(s.index)]
        if url <> invalid
            m.video.subtitleTrack = url
            if chosen then m.video.globalCaptionMode = "On"
            return
        end if
    end if
    if chosen then m.video.globalCaptionMode = "Off"
end sub

function subLabel(s as object) as string
    t = langName(s.language)
    if s.title <> invalid and s.title <> "" then t = t + " - " + s.title
    if s.forced = true then t = t + " (forced)"
    return t
end function

function audioLabel(a as object) as string
    t = langName(a.language)
    if a.title <> invalid and a.title <> "" then t = t + " - " + a.title
    ch = num(a.channels)
    if ch = 6 then t = t + " 5.1"
    if ch = 8 then t = t + " 7.1"
    if ch = 2 then t = t + " stereo"
    if a.codec <> invalid then t = t + " (" + UCase(a.codec) + ")"
    return t
end function

' ---------- while playing ----------

sub onState()
    st = m.video.state
    if st = "playing"
        navigate("launchReady")
        m.loading.visible = false
        m.reportTimer.control = "start"
        if m.pendingAudio <> invalid then applyDirectAudio()
        ' playStart is ignored by some players; make sure Resume really resumes.
        if m.resumeChecked <> true
            m.resumeChecked = true
            if m.startAt > 10 and m.video.position < m.startAt - 5 then m.video.seek = m.startAt
        end if
        if m.hinted <> true
            m.hinted = true
            toast("Press DOWN for audio and subtitles")
        end if
        report("playing")
    else if st = "paused"
        report("paused")
    else if st = "buffering"
        ' The trickplay UI shows its own spinner.
    else if st = "finished"
        m.reportTimer.control = "stop"
        if not m.exiting then onFinished()
    else if st = "error"
        m.reportTimer.control = "stop"
        if m.pb <> invalid and m.pb.method = "direct" and not m.triedHls
            ' The file looked playable but the Roku refused it: let the server convert it.
            m.triedHls = true
            m.startAt = m.video.position
            m.resumeChecked = false
            requestPlayback("hls")
        else
            fail("This video can't be played. " + toStr(m.video.errorMsg))
        end if
    end if
end sub

sub onPosition()
    at = m.video.position
    ' Skip intro / recap when the file has chapters named that way.
    ch = invalid
    for each c in m.chapters
        if c.skip <> invalid and at >= c.start and at < c["end"] - 2 then ch = c
    end for
    ' Near the end of an episode, offer the next one (credits often run long).
    if ch = invalid and m.item <> invalid and m.item["next"] <> invalid and num(m.item.duration) > 120 and at > num(m.item.duration) - 30
        ch = { skip: "next", start: at, "end": num(m.item.duration) }
    end if
    if ch <> invalid
        m.skipChapter = ch
        if ch.skip = "recap"
            m.skipText.text = "Press UP to skip recap"
        else if ch.skip = "sponsor"
            m.skipText.text = "Press UP to skip sponsor"
        else if ch.skip = "next"
            m.skipText.text = "Press UP for next episode"
        else
            m.skipText.text = "Press UP to skip intro"
        end if
        m.skip.visible = true
    else if m.skip.visible
        m.skip.visible = false
        m.skipChapter = invalid
    end if
end sub

sub onReportTimer()
    if m.video.state = "playing" then report("playing")
end sub

sub report(state as string)
    if m.item = invalid or m.pb = invalid then return
    at = m.video.position
    if state = "stopped" and at < 1 then return
    api("POST", "/api/items/" + m.id + "/progress", { position: at, state: state, method: m.pb.method, client: m.global.deviceName }, "ignore")
end sub

sub ignore(event as object)
end sub

sub stopServerJob()
    if m.pb <> invalid and m.pb.method = "hls" then api("POST", "/api/hls/stop", { s: m.session }, "ignore")
end sub

sub fail(message as string)
    m.loading.visible = false
    m.failDlg = messageDialog("Can't play this", [message], ["OK"], "onFailClosed")
end sub

sub onFailClosed()
    closeDialog()
    leave()
end sub

sub leave()
    m.exiting = true
    m.reportTimer.control = "stop"
    m.countdown.control = "stop"
    if m.video.state = "playing" or m.video.state = "paused" or m.video.state = "buffering" then report("stopped")
    m.video.control = "stop"
    stopServerJob()
    navigate("pop")
end sub

' ---------- end of an episode ----------

sub onFinished()
    m.finished = true
    if m.item <> invalid and m.item.duration <> invalid
        api("POST", "/api/items/" + m.id + "/progress", { position: num(m.item.duration), state: "stopped", method: m.pb.method, client: m.global.deviceName }, "ignore")
    end if
    stopServerJob()
    nxt = invalid
    if m.item <> invalid then nxt = m.item["next"]
    if nxt = invalid
        leave()
        return
    end if
    m.nextItem = nxt
    m.top.findNode("nextTitle").text = epCode(nxt) + "  " + toStr(nxt.title)
    m.top.findNode("nextThumb").uri = imageUrl(nxt.id, "poster", 600, nxt.artv)
    m.count = 10
    m.top.findNode("nextCount").text = "Starts in 10 seconds"
    m.upNext.visible = true
    m.nextButtons.setFocus(true)
    m.countdown.control = "start"
end sub

sub onTick()
    m.count = m.count - 1
    if m.count <= 0
        m.countdown.control = "stop"
        playNext()
    else
        m.top.findNode("nextCount").text = "Starts in " + m.count.ToStr() + " seconds"
    end if
end sub

sub onNextButton()
    m.countdown.control = "stop"
    if m.nextButtons.buttonSelected = 0 then playNext() else leave()
end sub

sub playNext()
    m.upNext.visible = false
    m.video.control = "stop"
    start(m.nextItem.id, 0)
    m.video.setFocus(true)
end sub

' ---------- audio and subtitle menu ----------

sub openMenu()
    if m.item = invalid then return
    root = CreateObject("roSGNode", "ContentNode")
    m.menuActions = []
    addMenu(root, "Subtitles", "", invalid)
    mark = "    "
    if m.sub = invalid then mark = "  > "
    addMenu(root, mark + "Off", "sub", invalid)
    if m.item.subtitles <> invalid
        for each s in m.item.subtitles
            mark = "    "
            if m.sub <> invalid and m.sub.kind = s.kind and m.sub.index = s.index then mark = "  > "
            label = subLabel(s)
            if s.kind = "burn" then label = label + " [image]"
            addMenu(root, mark + label, "sub", s)
        end for
    end if
    audios = m.item.audioTracks
    if audios <> invalid and audios.count() > 1
        addMenu(root, "", "", invalid)
        addMenu(root, "Audio", "", invalid)
        for i = 0 to audios.count() - 1
            mark = "    "
            if i = m.audioIndex then mark = "  > "
            addMenu(root, mark + audioLabel(audios[i]), "audio", i)
        end for
    end if
    if m.pb <> invalid
        addMenu(root, "", "", invalid)
        how = "Direct play"
        if m.pb.method = "hls" then how = "Converted by the server (HLS)"
        addMenu(root, how, "", invalid)
    end if
    m.menuList.content = root
    m.menu.visible = true
    m.menuList.jumpToItem = 1
    m.menuList.setFocus(true)
end sub

sub addMenu(root as object, label as string, action as string, value as dynamic)
    n = root.createChild("ContentNode")
    n.title = label
    m.menuActions.push({ action: action, value: value })
end sub

sub closeMenu()
    m.menu.visible = false
    m.video.setFocus(true)
end sub

sub onMenuPick()
    a = m.menuActions[m.menuList.itemSelected]
    if a.action = "" then return
    closeMenu()
    if a.action = "sub"
        wasBurn = m.sub <> invalid and m.sub.kind = "burn"
        m.sub = a.value
        isBurn = m.sub <> invalid and m.sub.kind = "burn"
        if wasBurn or isBurn
            restartHere()
        else
            applySubtitle(true)
        end if
    else if a.action = "audio"
        m.audioIndex = a.value
        if m.pb <> invalid and m.pb.method = "direct"
            m.pendingAudio = a.value
            applyDirectAudio()
        else
            restartHere()
        end if
    end if
end sub

' The Roku switches audio in files it plays itself.
sub applyDirectAudio()
    tracks = m.video.availableAudioTracks
    i = m.pendingAudio
    if tracks <> invalid and i <> invalid and i < tracks.count()
        m.video.audioTrack = tracks[i].Track
        m.pendingAudio = invalid
    end if
end sub

' Ask the server for a new stream (other audio track or picture subtitles) from the current position.
sub restartHere()
    m.startAt = m.video.position
    m.resumeChecked = false
    m.video.control = "stop"
    stopServerJob()
    m.session = newSession()
    m.loading.visible = true
    m.triedHls = false
    requestPlayback("auto")
end sub

function onKeyEvent(key as string, press as boolean) as boolean
    if not press then return false
    if m.menu.visible
        if key = "back" or key = "options" or key = "left"
            closeMenu()
            return true
        end if
        return false
    end if
    if m.upNext.visible
        if key = "back"
            m.countdown.control = "stop"
            leave()
            return true
        end if
        return false
    end if
    if key = "back"
        leave()
        return true
    else if key = "replay"
        ' Instant replay: back 15 seconds (Roku asks for 10 to 25).
        back = m.video.position - 15
        if back < 0 then back = 0
        m.video.seek = back
        return true
    else if key = "down"
        ' Roku keeps * for its own options during playback (rule 4.4); Silo's audio and subtitle menu is on Down.
        openMenu()
        return true
    else if key = "up" and m.skip.visible and m.skipChapter <> invalid and m.skipChapter.skip = "next"
        m.skip.visible = false
        m.exiting = true
        report("stopped")
        api("POST", "/api/items/" + m.id + "/progress", { position: num(m.item.duration), state: "stopped", method: m.pb.method, client: m.global.deviceName }, "ignore")
        stopServerJob()
        m.nextItem = m.item["next"]
        playNext()
        return true
    else if key = "up" and m.skip.visible and m.skipChapter <> invalid
        m.video.seek = m.skipChapter["end"]
        m.skip.visible = false
        return true
    end if
    return false
end function
