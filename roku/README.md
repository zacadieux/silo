# Silo for Roku

A Roku app for your Silo server: sign in once, pick who's watching, and browse and play your movies, shows and music on the TV.

- **Sign in without typing a password on the remote.** The TV shows a 6-letter code; open Silo on your phone, go to **Account → Enter a TV code** (or `http://your-server:8096/#/link`) and type it. Username and password sign-in works too (and is the only option in the Channel Store version, as Roku requires).
- **Profiles.** "Who's watching?" appears when the account has more than one profile. PINs and kids rating limits work the same as on the web.
- **Home** with your libraries, Continue watching, Next up, Favorites and the newest additions in each library. Press `*` on any card to mark it watched, favorite it, take it off Continue watching or jump to its show. **Library grids** with sorting and Unwatched / Favorites filters (press `*`), **show pages** with seasons, **episode lists** with plots and progress, **artist and album pages**, and **search**.
- **Seek thumbnails** while fast-forwarding and rewinding, made by the server.
- **Playback.** Files the Roku can decode (MP4 and MKV with H.264, HEVC, AAC, AC3/E-AC3, FLAC and so on, checked on your model) play as they are, with instant seeking. Everything else streams through Silo's adaptive HLS. Resume where you left off, watched marks and Continue watching sync with the web app. In the last 30 seconds of an episode, press Up to start the next one; otherwise it starts on its own after a 10-second countdown. If videos stutter on Wi-Fi, turn off **Settings → Direct play** and Silo streams everything adaptively.
- **Subtitles and audio.** Your profile's language preferences pick the tracks. Press Down while watching to change subtitles or audio (`*` opens Roku's own options, including caption style). Subtitles show when the TV's captions are on, or when you pick a track. Text subtitles load as WebVTT; Blu-ray and DVD picture subtitles are drawn into the video by the server. Files with chapters named Intro or Recap get a **Skip intro** prompt (press Up).
- **Music** keeps playing while you browse (a *Now playing* tile appears on Home). Left/Right skip songs, Play/Pause works on every screen.
- **Signed out from the web?** The TV notices and goes back to the sign-in screen.

## What you need

- A Roku (any model from the last several years; Roku OS 11 or newer).
- Silo 0.9 or newer, reachable from the TV. On your home network the usual `http://192.168.x.x:8096` address works. Over the internet, use HTTPS with a real certificate (a reverse proxy such as Caddy or Nginx Proxy Manager); Rokus refuse self-signed certificates.
- A phone or computer on the same network as the Roku to install the app.

## Install it (sideloading in developer mode)

Roku lets you install your own apps by turning on developer mode. It's free, takes about five minutes, and doesn't affect your other apps.

### 1. Turn on developer mode

1. Using the Roku remote, press **Home 3 times, Up 2 times, then Right, Left, Right, Left, Right**.
2. The *Developer Settings* screen opens. Write down the address it shows (for example `http://192.168.1.50`).
3. Choose **Enable installer and restart**, accept the SDK license agreement, and choose a **developer web server password**. The Roku restarts.

### 2. Get the app file

Use whichever is easiest:

- **From the Silo project files**: `silo-roku-v0.9.zip`.
- **From GitHub**: on the repository's **Actions** tab, open the latest *Roku app* run and download the `silo-roku` artifact. GitHub wraps it in a zip; unzip that once to get `silo-roku.zip`.
- **Build it yourself**: `roku/build.sh` writes `roku/dist/silo-roku.zip`.

Don't unzip `silo-roku.zip` itself. The Roku wants the zip.

### 3. Upload it to the Roku

1. On a computer or phone on the same network, open the address from step 1 (`http://192.168.1.50`) in a browser.
2. Sign in with the username **rokudev** and the password you chose.
3. Under *Development Application Installer*, choose **Upload**, pick `silo-roku.zip`, then **Install** (or **Replace** when updating).

Silo opens on the TV right away, and stays in your list of apps (at the end, marked as the developer app) after restarts.

From a terminal you can do the same in one step:

```sh
ROKU_IP=192.168.1.50 ROKU_PASS=your-dev-password roku/build.sh install
```

### 4. Connect and sign in

1. Type your server's address, for example `192.168.1.20` or `192.168.1.20:8096` (8096 is added when you leave out the port), or a full `https://` address.
2. A code appears. On your phone, open Silo, go to **Account → Enter a TV code**, and type it. Or choose **Sign in with password** on the TV.
3. Pick a profile, and you're in. The TV stays signed in; it never asks again unless you sign it out.

## Updating

Upload the new zip the same way and choose **Replace**. Your server address and sign-in are kept.

## Signing a TV out

On the TV: **Settings → Sign out of this TV**. From anywhere else: in Silo on the web, **Account → TVs and devices → Sign out** next to the TV. TV sign-ins last a year from when they were last used (`SILO_DEVICE_DAYS` changes that).

## Remote buttons

| Where | Button | Does |
| --- | --- | --- |
| Everywhere | Back | Previous screen |
| Home | `*` | Quick actions for the focused card |
| Home | Back | Exit Silo (asks first) |
| Library | `*` | Sort, filter (Unwatched, Favorites), and Artists/Albums for music |
| Episode list | `*` | Episode details |
| Album | `*` | Shuffle the album |
| Details | Play | Play or resume |
| Playing a video | Down | Silo's subtitle and audio menu |
| Playing a video | `*` | Roku's options (captions on/off and style) |
| Playing a video | Instant replay | Back 15 seconds |
| Playing a video | Up | Skip intro or recap, or play the next episode near the end (when shown) |
| Now playing | Left / Right | Previous / next song |
| Now playing | `*` | Stop the music |
| Who's watching | `*` | Sign out of this TV |

## Publishing to the Roku Channel Store

See [STORE.md](STORE.md): signing the package (`./build.sh genkey`, then `./build.sh package`), what to fill in on the Roku Developer Dashboard, and the test server Roku's reviewers need.

## Limitations

- A sideloaded copy isn't the store version, and Roku allows one sideloaded app at a time per TV.
- Seek-bar thumbnails are made the first time a title plays on a TV (usually within a minute for a movie), so the very first play may not have them.
- Picture subtitles and files the Roku can't decode use the server's CPU while they play, the same as in a browser.
- The server address isn't found automatically; you type it once.

## For developers

The app is plain BrightScript and SceneGraph with no build step:

- `source/main.brs` starts `components/MainScene`, which holds the screen stack and the music player.
- `components/screens/` has one component per screen; screens ask for navigation by setting `m.global.nav`.
- `components/common/ApiTask` makes HTTP requests off the render thread with `Authorization: Bearer <token>`; artwork and media URLs use signed links or `api_key`.
- `components/common/utils.brs` has shared helpers, including the same audio and subtitle picking rules as the web player.

`npx brighterscript --project roku/bsconfig.json` compile-checks everything (the *Roku app* GitHub workflow runs it on every change). To debug on a TV, `telnet <roku-ip> 8085` shows the app's log and errors.

Server endpoints the app uses, added in Silo 0.9:

| Endpoint | What it does |
| --- | --- |
| `POST /api/devices/pair` `{device}` | Starts sign-in with a code. Returns `{code, secret, expiresIn, interval}`. No sign-in needed. |
| `POST /api/devices/pair/poll` `{code, secret}` | `{status: "pending"}` until someone links the code, then `{status: "linked", token}` once. |
| `POST /api/devices/link` `{code}` | Signed-in web user links a TV's code to their profile. |
| `POST /api/login` `{username, password, device}` | With `device`, opens a long-lived device session and returns the token without setting a cookie. |
| `GET /api/devices`, `DELETE /api/devices/:id` | TVs signed in to the account; sign one out. |
| `GET /api/items/:id/playback?containers=…&video=…&audioCodecs=…&maxHeight=…` | With a device's capabilities, returns `direct` when it can play the file as it is (and `container`), otherwise an HLS URL. Includes `sig` for subtitle URLs. |
