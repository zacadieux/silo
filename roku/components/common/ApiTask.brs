sub init()
    m.top.functionName = "runRequest"
end sub

sub runRequest()
    ' Always answer, even if something unexpected fails, so screens never wait forever.
    try
        request()
    catch e
        print "[api] "; m.top.method; " "; m.top.path; " failed: "; e.message
        m.top.response = { ok: false, status: 0, data: invalid, error: "Request failed: " + e.message }
    end try
end sub

sub request()
    url = m.top.url
    if url = invalid or url = "" then url = m.global.server + m.top.path
    xfer = CreateObject("roUrlTransfer")
    port = CreateObject("roMessagePort")
    xfer.SetMessagePort(port)
    xfer.SetUrl(url)
    if LCase(Left(url, 6)) = "https:"
        ' Roku's bundle of public certificate authorities; no client certificate is needed.
        xfer.SetCertificatesFile("common:/certs/ca-bundle.crt")
    end if
    xfer.EnableEncodings(true)
    xfer.RetainBodyOnError(true)
    xfer.AddHeader("Accept", "application/json")
    token = m.global.token
    if token <> invalid and token <> "" then xfer.AddHeader("Authorization", "Bearer " + token)

    method = UCase(m.top.method)
    started = false
    if method = "GET"
        started = xfer.AsyncGetToString()
    else
        xfer.AddHeader("Content-Type", "application/json")
        xfer.SetRequest(method)
        body = m.top.body
        if body = invalid then body = {}
        started = xfer.AsyncPostFromString(FormatJson(body))
    end if

    result = { ok: false, status: 0, data: invalid, error: "" }
    if not started
        result.error = "Couldn't start the request"
        m.top.response = result
        return
    end if

    msg = wait(m.top.timeoutSeconds * 1000, port)
    if type(msg) = "roUrlEvent"
        code = msg.GetResponseCode()
        text = msg.GetString()
        data = invalid
        if text <> invalid and text <> "" then data = ParseJson(text)
        result.status = code
        result.data = data
        result.ok = code >= 200 and code < 300
        ' The TV was signed out (from the web, or the session ended): go back to sign-in.
        if code = 401 and token <> invalid and token <> "" and Left(m.top.path, 11) <> "/api/login" and Left(m.top.path, 15) <> "/api/profiles/"
            m.global.nav = { action: "signOut", message: "This TV was signed out. Please sign in again." }
        end if
        if not result.ok
            if code < 0
                result.error = "Can't reach the server (" + msg.GetFailureReason() + ")"
            else if type(data) = "roAssociativeArray" and data.error <> invalid
                result.error = data.error
            else
                result.error = "The server answered " + code.ToStr()
            end if
        end if
    else
        xfer.AsyncCancel()
        result.error = "The server didn't answer in time"
    end if
    m.top.response = result
end sub
