' Helpers shared by the screens. Each component that includes this file gets its own copy.

' Start a request. `callback` names a sub in the calling component that receives the roSGNodeEvent;
' event.getData() is { ok, status, data, error } and event.getRoSGNode().tag is `tag`.
function api(method as string, path as string, body as dynamic, callback as string, tag = "" as string) as object
    t = CreateObject("roSGNode", "ApiTask")
    t.method = method
    t.path = path
    if body <> invalid then t.body = body
    t.tag = tag
    t.observeField("response", callback)
    t.control = "RUN"
    if m.apiTasks = invalid then m.apiTasks = []
    m.apiTasks.push(t)
    if m.apiTasks.count() > 24 then m.apiTasks.shift()
    return t
end function

function imageUrl(id as dynamic, kind as string, width as integer, version = invalid as dynamic) as string
    u = m.global.server + "/api/items/" + toStr(id) + "/image?w=" + width.ToStr() + "&api_key=" + m.global.token
    if kind = "backdrop" then u = u + "&type=backdrop"
    if version <> invalid then u = u + "&v=" + toStr(version)
    return u
end function

' Absolute URL for a path the server returned ("/api/items/1/stream?...").
function absUrl(path as string) as string
    if LCase(Left(path, 4)) = "http" then return path
    return m.global.server + path
end function

function toStr(v as dynamic) as string
    if v = invalid then return ""
    t = type(v)
    if t = "roString" or t = "String" then return v
    if t = "roInteger" or t = "roInt" or t = "Integer" or t = "roLongInteger" or t = "LongInteger" then return v.ToStr()
    if t = "roFloat" or t = "Float" or t = "roDouble" or t = "Double"
        if v = Int(v) then return Int(v).ToStr()
        return Str(v).Trim()
    end if
    if t = "roBoolean" or t = "Boolean"
        if v then return "true"
        return "false"
    end if
    if GetInterface(v, "ifToStr") <> invalid then return v.ToStr()
    return ""
end function

function num(v as dynamic) as float
    if v = invalid then return 0
    t = type(v)
    if t = "roString" or t = "String" then return Val(v)
    if t = "roBoolean" or t = "Boolean" then return 0
    return v
end function

function fmtTime(seconds as dynamic) as string
    s = Int(num(seconds))
    if s < 0 then s = 0
    h = Int(s / 3600)
    mi = Int((s mod 3600) / 60)
    se = s mod 60
    if h > 0 then return h.ToStr() + ":" + pad2(mi) + ":" + pad2(se)
    return mi.ToStr() + ":" + pad2(se)
end function

function pad2(n as integer) as string
    if n < 10 then return "0" + n.ToStr()
    return n.ToStr()
end function

' "1 h 52 min" style length.
function fmtLength(seconds as dynamic) as string
    s = Int(num(seconds))
    if s <= 0 then return ""
    h = Int(s / 3600)
    mi = Int((s mod 3600) / 60)
    if h > 0 and mi > 0 then return h.ToStr() + " h " + mi.ToStr() + " min"
    if h > 0 then return h.ToStr() + " h"
    if mi = 0 then return s.ToStr() + " s"
    return mi.ToStr() + " min"
end function

function epCode(item as object) as string
    if item.parentIndex = invalid or item.index = invalid then return ""
    return "S" + toStr(item.parentIndex) + ":E" + toStr(item.index)
end function

' One line under a card's title.
function itemSubtitle(item as object) as string
    t = item.type
    if t = "episode"
        s = epCode(item)
        if item.seriesTitle <> invalid then s = item.seriesTitle + "  " + s
        return s
    else if t = "series" or t = "artist"
        if num(item.unplayed) > 0 and t = "series" then return item.unplayed.ToStr() + " unwatched"
        if item.childCount <> invalid and t = "artist" then return item.childCount.ToStr() + " songs"
        return toStr(item.year)
    else if t = "album"
        if item.artist <> invalid then return item.artist
        return toStr(item.year)
    else if t = "track"
        return toStr(item.artist)
    end if
    return toStr(item.year)
end function

' Content node for a card. shape: portrait | wide | square | menu
function cardNode(item as object, shape as string) as object
    n = CreateObject("roSGNode", "ContentNode")
    n.addFields({ shape: shape, subtitle: itemSubtitle(item), progress: 0.0, played: false, unplayed: 0, kind: item.type, action: "", item: item })
    n.title = toStr(item.title)
    n.id = toStr(item.id)
    w = 300
    kind = "poster"
    if shape = "wide"
        w = 480
        if item.type <> "episode" and item.hasBackdrop = true then kind = "backdrop"
    end if
    n.hdPosterUrl = imageUrl(item.id, kind, w, item.artv)
    if num(item.duration) > 0 and num(item.position) > 0
        n.progress = item.position / item.duration
    end if
    if item.played = true then n.played = true
    if item.unplayed <> invalid and item.type = "series" then n.unplayed = item.unplayed
    return n
end function

function menuNode(title as string, action as string, extra = {} as object) as object
    n = CreateObject("roSGNode", "ContentNode")
    n.addFields({ shape: "menu", subtitle: "", progress: 0.0, played: false, unplayed: 0, kind: "menu", action: action, item: extra })
    n.title = title
    return n
end function

sub navigate(action as string, args = {} as object)
    args.action = action
    m.global.nav = args
end sub

sub toast(text as string)
    navigate("toast", { text: text })
end sub

function regRead(key as string) as dynamic
    sec = CreateObject("roRegistrySection", "silo")
    if sec.Exists(key) then return sec.Read(key)
    return invalid
end function

sub regWrite(key as string, value as string)
    sec = CreateObject("roRegistrySection", "silo")
    sec.Write(key, value)
    sec.Flush()
end sub

sub regDelete(key as string)
    sec = CreateObject("roRegistrySection", "silo")
    sec.Delete(key)
    sec.Flush()
end sub

function showDialog(dlg as object)
    m.top.getScene().dialog = dlg
end function

' A message box. `callback` receives buttonSelected events; close it with closeDialog().
function messageDialog(title as string, lines as object, buttons as object, callback = "" as string) as object
    d = CreateObject("roSGNode", "StandardMessageDialog")
    d.title = title
    d.message = lines
    d.buttons = buttons
    if callback <> "" then d.observeField("buttonSelected", callback)
    if callback = "" then d.observeField("buttonSelected", "closeDialog")
    showDialog(d)
    return d
end function

sub closeDialog()
    d = m.top.getScene().dialog
    if d <> invalid then d.close = true
end sub

' OK is always the last button, so pressing Down past the keyboard always lands on it (Back cancels).
function keyboardDialog(title as string, text as string, callback as string, secure = false as boolean, message = invalid as dynamic, extraButtons = [] as object) as object
    d = CreateObject("roSGNode", "StandardKeyboardDialog")
    d.title = title
    d.text = text
    if message <> invalid then d.message = message
    buttons = []
    buttons.append(extraButtons)
    buttons.push("OK")
    d.buttons = buttons
    if secure
        d.keyboardDomain = "password"
        if d.textEditBox <> invalid then d.textEditBox.secureMode = true
    end if
    d.observeField("buttonSelected", callback)
    showDialog(d)
    return d
end function

' Accept "192.168.1.20", "nas:8096" or a full URL; default to http and Silo's port.
function normalizeServer(input as string) as string
    s = input.Trim()
    while Right(s, 1) = "/"
        s = Left(s, Len(s) - 1)
    end while
    if s = "" then return ""
    hasScheme = LCase(Left(s, 7)) = "http://" or LCase(Left(s, 8)) = "https://"
    if not hasScheme
        s = "http://" + s
        rest = Mid(s, 8)
        host = rest
        slash = Instr(1, rest, "/")
        if slash > 0 then host = Left(rest, slash - 1)
        if Instr(1, host, ":") = 0 then s = "http://" + host + ":8096" + Mid(rest, Len(host) + 1)
    end if
    return s
end function

function deviceName() as string
    di = CreateObject("roDeviceInfo")
    name = ""
    if FindMemberFunction(di, "GetFriendlyName") <> invalid then name = di.GetFriendlyName()
    if name = invalid or name = "" then name = di.GetModelDisplayName()
    if name = invalid or name = "" then name = "Roku"
    if Instr(1, LCase(name), "roku") = 0 then name = name + " (Roku)"
    return name
end function

' What this Roku can play without the server converting it, as /playback query parameters.
function deviceCaps() as string
    di = CreateObject("roDeviceInfo")
    video = ["h264"]
    if di.CanDecodeVideo({ codec: "hevc" }).result = true
        video.push("hevc")
        if di.CanDecodeVideo({ codec: "hevc", profile: "main 10" }).result = true then video.push("hevc-10bit")
    end if
    if di.CanDecodeVideo({ codec: "vp9" }).result = true then video.push("vp9")
    if di.CanDecodeVideo({ codec: "av1" }).result = true then video.push("av1")
    audio = ["aac", "mp3"]
    for each c in ["ac3", "eac3", "flac", "alac", "pcm_s16le", "opus", "vorbis"]
        codec = c
        if c = "pcm_s16le" then codec = "lpcm"
        r = di.CanDecodeAudio({ codec: codec })
        if r <> invalid and r.result = true then audio.push(c)
    end for
    maxH = "1080"
    mode = di.GetVideoMode()
    if Left(mode, 4) = "2160" then maxH = "2160"
    if Left(mode, 4) = "720p" then maxH = "720"
    return "containers=mp4,mkv,mov&video=" + video.join(",") + "&audioCodecs=" + audio.join(",") + "&maxHeight=" + maxH
end function

' Same rules as the web player: pick audio and subtitle tracks from the profile's preferences.
function sameLang(a as dynamic, b as dynamic) as boolean
    if a = invalid or b = invalid or a = "" or b = "" then return false
    x = LCase(a)
    y = LCase(b)
    if x = y then return true
    pairs = [["en", "eng"], ["fr", "fre", "fra"], ["de", "ger", "deu"], ["es", "spa"], ["it", "ita"], ["ja", "jpn"], ["pt", "por"], ["nl", "dut", "nld"], ["ru", "rus"], ["zh", "chi", "zho"], ["ko", "kor"], ["sv", "swe"], ["no", "nor"], ["da", "dan"], ["fi", "fin"], ["pl", "pol"]]
    for each p in pairs
        hx = false
        hy = false
        for each c in p
            if c = x then hx = true
            if c = y then hy = true
        end for
        if hx and hy then return true
    end for
    return false
end function

function pickTracks(item as object, prefs as dynamic) as object
    if prefs = invalid then prefs = {}
    audios = item.audioTracks
    if audios = invalid then audios = []
    subs = item.subtitles
    if subs = invalid then subs = []
    audio = 0
    if prefs.audioLanguage <> invalid and prefs.audioLanguage <> ""
        for i = 0 to audios.count() - 1
            if sameLang(audios[i].language, prefs.audioLanguage) then
                audio = i
                exit for
            end if
        end for
    else
        for i = 0 to audios.count() - 1
            if audios[i]["default"] = true then
                audio = i
                exit for
            end if
        end for
    end if
    mode = prefs.subtitleMode
    if mode = invalid or mode = "" then mode = "forced"
    subLang = prefs.subtitleLanguage
    if subLang = invalid or subLang = "" then subLang = prefs.audioLanguage
    audioLang = invalid
    if audios.count() > audio then audioLang = audios[audio].language
    ' Text subtitles first; picture subtitles need the video re-encoded.
    inLang = []
    for each pass in ["text", "burn"]
        for each s in subs
            isBurn = s.kind = "burn"
            if (pass = "burn") = isBurn
                if subLang = invalid or subLang = "" or sameLang(s.language, subLang) then inLang.push(s)
            end if
        end for
    end for
    forced = invalid
    for each s in inLang
        if s.forced = true then
            forced = s
            exit for
        end if
    end for
    if forced = invalid and (subLang = invalid or subLang = "")
        for each s in subs
            if s.forced = true then
                forced = s
                exit for
            end if
        end for
    end if
    full = invalid
    for each s in inLang
        if s.forced <> true then
            full = s
            exit for
        end if
    end for
    if full = invalid then full = forced
    pick = invalid
    if mode = "always"
        pick = full
    else if mode = "auto"
        if audioLang <> invalid and subLang <> invalid and subLang <> "" and not sameLang(audioLang, subLang) then pick = full else pick = forced
    else if mode = "forced"
        pick = forced
    end if
    return { audio: audio, sub: pick }
end function

function langName(code as dynamic) as string
    if code = invalid or code = "" then return "Unknown"
    names = { eng: "English", en: "English", fre: "French", fra: "French", fr: "French", ger: "German", deu: "German", de: "German", spa: "Spanish", es: "Spanish", ita: "Italian", it: "Italian", jpn: "Japanese", ja: "Japanese", por: "Portuguese", pt: "Portuguese", dut: "Dutch", nld: "Dutch", rus: "Russian", chi: "Chinese", zho: "Chinese", kor: "Korean", swe: "Swedish", nor: "Norwegian", dan: "Danish", fin: "Finnish", pol: "Polish", und: "Unknown" }
    n = names[LCase(code)]
    if n = invalid then return UCase(code)
    return n
end function

' Open whatever was picked on a card.
sub openItem(item as object)
    t = item.type
    if t = "season" or t = "album"
        navigate("push", { screen: "ListScreen", id: item.id })
    else if t = "track"
        navigate("playMusic", { id: item.id })
    else
        navigate("push", { screen: "DetailsScreen", id: item.id })
    end if
end sub
