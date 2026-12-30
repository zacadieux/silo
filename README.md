# Silo

A self-hosted media server for your movies, TV shows and music. Point it at folders (including external hard drives), and it scans them, pulls artwork and details, and streams everything to any browser on your network: direct play when the browser can handle the file, and on-the-fly ffmpeg transcoding when it can't.

- **Movies, TV and music libraries** with automatic scanning of local folders and drives
- **Tidy libraries**: when a movie or episode is there as several files, the best one is shown and the others are hidden (other cuts and different lengths are not treated as duplicates); episodes whose title, date or running number doesn't fit their number are listed where they belong, checked against the online episode list. Files are never changed, moved or deleted, and everything can be undone in Dashboard › Libraries
- **Artwork and details** from `.nfo` files (written by Jellyfin, Kodi, tinyMediaManager, Radarr/Sonarr), file names, folder artwork (`poster.jpg`, `folder.jpg`, `cover.jpg`, `fanart.jpg`), and embedded music tags and cover art. What's missing is looked up online: at [TMDB](https://www.themoviedb.org) with a free key, and without one at [TVmaze](https://www.tvmaze.com) (shows, CC BY-SA) and Wikipedia (movies). A title is only matched when its name and year fit; *⋯ › Artwork and match* on any title lets you pick another poster or the right movie. Ids in names (`{tmdb-949}`, `[imdbid-tt0113277]`) are used when present. Turn it all off in Dashboard › Settings
- **Web player** with resume, seeking, subtitles (embedded text tracks, `.srt`/`.vtt`/`.ass` files next to the video, and Blu-ray/DVD picture subtitles drawn into the video), audio track choice, quality selection, drag-to-seek with previews, subtitle size and timing, an episode list, and a next-episode countdown (it asks if you're still watching after three in a row)
- **Fix anything by hand**: admins can edit a title, year, plot, genres, rating or collection and upload (or link) their own poster and backdrop. Edits are kept through rescans and online lookups, and *Undo all edits* goes back to what the files say
- **Renaming-safe:** rename or move files and they keep their watch history, favorites and playlists
- **HDR** movies keep their colours when converted for ordinary screens
- **Library check** on the Dashboard: files that can't be read, and titles you have twice
- **More like this** on every movie and show, clickable genres, and **🎲 Surprise me** to open something unwatched
- **Daily backups** of users, history and playlists, plus one before each update
- **History** of everything you've watched, and a ✕ to take something off Continue watching
- **Home spotlight**, one-click play from any poster, and endless scrolling through big libraries
- **Chapters and Skip intro**: chapter marks on the seek bar, and a Skip intro / Skip recap button when a chapter is named that way. Also playback speed, picture-in-picture, and keyboard shortcuts (press `?` in the player)
- **Language preferences** per user: pick your audio language and when subtitles should come on, and every video starts with the right tracks
- **Music player** bar with queue, shuffle, repeat, **synced lyrics**, and media keys / lock screen controls
- **Favorites**: ♡ any movie, show, album or song; they get a shelf on Home, a page of their own, and a library filter
- **Playlists** of songs, episodes and movies, and **movie collections** from `.nfo` sets
- **New files show up on their own**: Silo watches your library folders and scans about 20 seconds after something changes
- **Cast** to Chromecast (Chrome, Android) or AirPlay (Safari, iPhone), and **copy a stream link** for VLC or any other player
- **Roku app** in [`roku/`](roku/README.md): sign in with a code from your phone, pick a profile, browse Home, libraries, shows and music, and play with resume, subtitles, audio tracks, Skip intro, seek thumbnails and Up next. Files the Roku can decode play as they are; the rest stream through adaptive HLS. Install it with Roku's free developer mode
- **Installable app**: "Install" / "Add to Home Screen" on phones and desktops (needs HTTPS, see below)
- **Now playing** in the Dashboard: who is watching what, on which device, and whether it's direct play or transcoding
- **Streaming**: direct play with HTTP range requests, remuxing (copy the video, convert audio/container) and full transcoding to H.264/AAC, with optional Intel/AMD (VAAPI) or NVIDIA hardware encoding
- **Profiles**: several people can share one account and pick *Who's watching?* after signing in. Each profile has its own avatar, optional 4-digit PIN, watch history, Continue watching, favorites, playlists and language settings. **Kids profiles** only see movies and shows up to an age rating you choose
- **Accounts**: an admin plus as many users as you like, each with their own watch history and "continue watching". Admins can limit a user to certain libraries (for example a kids account that only sees Kids Movies)
- **Safe with external drives**: if a drive is unplugged when a scan runs, Silo marks the folder offline and keeps its items and watch history instead of deleting them
- **Small**: Node.js 22, built-in SQLite, ffmpeg. No other dependencies.

## Install with Portainer

### Option A: from a Git repository

1. In Portainer go to **Stacks > Add stack**, name it `silo`, and choose **Repository**.
2. Repository URL: this repo's URL. Compose path: `docker-compose.yml`.
3. Under **Environment variables**, add at least `MEDIA_DRIVE_1` (see [External hard drives](#external-hard-drives)). `stack.env.example` lists all of them.
4. Click **Deploy the stack**, then open `http://<server-ip>:8096`.

### Option B: paste into the web editor (uses the published image)

The included GitHub Actions workflow publishes `ghcr.io/<owner>/silo:latest` on every push to `main`.

1. **Stacks > Add stack > Web editor**, and paste `docker-compose.portainer.yml`.
2. Set the environment variables at the bottom of the page.
3. **Deploy the stack**.

If the GHCR package is private, either make it public (GitHub > your profile > Packages > silo > Package settings) or add `ghcr.io` as a registry in Portainer with a GitHub token.

### First run

Open Silo in a browser. It asks you to create the admin account, then takes you to the **Dashboard** where you add libraries. Click **Browse** to pick folders: every drive you mounted shows up as a button at the top of the folder picker.

## External hard drives

Docker containers only see host folders you mount into them. Mount each drive under `/media` inside the container, read-only:

```yaml
volumes:
  - ${MEDIA_DRIVE_1}:/media/drive1:ro
  - ${MEDIA_DRIVE_2}:/media/drive2:ro
```

Set `MEDIA_DRIVE_1`, `MEDIA_DRIVE_2`, … to where the drives are mounted **on the host**. Common places:

| Host | Where drives usually mount |
| --- | --- |
| Ubuntu / Debian desktop | `/media/<your-user>/<drive-label>` |
| Linux server (fstab) | wherever you chose, e.g. `/mnt/usb1` |
| Raspberry Pi OS | `/media/<your-user>/<drive-label>` |
| Unraid (Unassigned Devices) | `/mnt/disks/<drive>` |
| Synology | `/volumeUSB1/usbshare` |
| TrueNAS SCALE | `/mnt/<pool>/<dataset>` |
| Docker Desktop (Windows) | `E:/` style paths, e.g. `E:/Movies:/media/e:ro` |
| Docker Desktop (macOS) | `/Volumes/<drive>` (add it under Settings > Resources > File sharing) |

Tips for drives on a Linux server:

- **Give the drive a fixed mount point.** Desktop automounts change if the label changes and only happen when someone logs in. On a server, add the drive to `/etc/fstab` by UUID so it mounts at boot to the same path:
  ```
  # find the UUID with: lsblk -f
  UUID=1234-ABCD  /mnt/usb1  exfat  defaults,nofail,uid=1000,gid=1000  0  0
  ```
  `nofail` lets the machine boot when the drive is unplugged. For NTFS use `ntfs3` (or `ntfs-3g`), for ext4 drop the `uid`/`gid` options and make sure files are readable.
- **Permissions.** Silo runs as `PUID:PGID` (default `1000:1000`). That user must be able to read your media. Run `id` on the host to see your user's ids and set `PUID`/`PGID` to match. For NTFS/exFAT/FAT drives, the `uid=`/`gid=` mount options decide the owner.
- **Plugging drives in later.** A drive mounted after the container started won't appear inside it unless you restart the stack. To make hot-plugged drives show up automatically, mount the *parent* folder with mount propagation (Linux only; the compose file has a commented example):
  ```yaml
  - type: bind
    source: /media/zac
    target: /media/usb
    read_only: true
    bind:
      propagation: rslave
  ```
  If Docker answers "is mounted on / but it is not a shared or slave mount", your host's root mount isn't shared. Use the plain `:ro` mounts instead and restart the stack after plugging in a drive.
- **Unplugged drives.** If a library folder is missing or empty during a scan, Silo leaves its items alone and shows the folder as *offline* in the Dashboard. Plug the drive back in and rescan.

## Organising media

```
Movies/
  The Matrix (1999)/
    The Matrix (1999).mkv
    The Matrix (1999).en.srt     ← external subtitles (any language tag)
    poster.jpg                   ← optional artwork
    fanart.jpg
  Heat.1995.1080p.BluRay.mkv     ← scene-style names work too

TV/
  Some Show (2019)/
    poster.jpg
    Season 1/
      Some Show S01E01 Pilot.mkv
      Some Show - 1x02 - Second.mp4
    Specials/
      Episode 1.mkv

Music/
  Artist/
    Album/
      cover.jpg                  ← or embedded artwork
      01 - Track.flac            ← tags are read from the file first
      01 - Track.lrc             ← optional lyrics (synced .lrc or plain .txt)
```
Episodes go in the season their folder says: `Season 5`, `Season 05 (1993)`, `Some Show S05 1080p` and `Specials` are all understood, and within them names like `03 - Title` or `Some Show 503` too.


A library can have several folders, for example one on each drive.

If you're coming from Jellyfin, Kodi or Plex with a metadata manager, Silo reads the `.nfo` files next to your media (`Movie (Year).nfo` or `movie.nfo`, `tvshow.nfo`, and one per episode) for titles, plots, genres and ratings. A movie or show with a plot in its NFO skips the online lookup.

## Configuration

All settings are environment variables:

| Variable | Default | |
| --- | --- | --- |
| `SILO_PORT` | `8096` | Port inside the container (map it with `ports:`) |
| `SILO_DATA_DIR` | `/config` in Docker, `./data` otherwise | Database and caches |
| `SILO_MEDIA_ROOT` | `/media` | Where the folder picker starts |
| `SILO_FREE_SOURCES` | `1` | `0` turns off TVmaze and Wikipedia lookups (also a switch in Settings) |
| `TMDB_API_KEY` | | TMDB v3 key or v4 read token. Can also be set in Dashboard > Settings |
| `SILO_SCAN_INTERVAL_MINUTES` | `60` | Automatic rescans; `0` turns them off. Silo also scans 5 s after starting |
| `SILO_MAX_TRANSCODES` | `4` | Concurrent ffmpeg streams |
| `SILO_VIDEO_ENCODER` | `libx264` | `h264_vaapi` (Intel/AMD, pass `/dev/dri`), `h264_nvenc` (NVIDIA, needs the NVIDIA container toolkit), `h264_qsv` |
| `SILO_VAAPI_DEVICE` | `/dev/dri/renderD128` | Render node for VAAPI |
| `SILO_WATCH` | on | `0` turns off folder watching (periodic scans still run) |
| `SILO_WATCH_DELAY_SECONDS` | `20` | Wait this long after the last change before scanning, so big copies finish first |
| `SILO_SESSION_DAYS` | `30` | How long sign-ins last |
| `SILO_DEVICE_DAYS` | `365` | How long a TV (Roku app) stays signed in since it was last used |
| `SILO_TRUST_PROXY` | off | Set to `1` behind a reverse proxy so the sign-in limit (10 failures per 15 minutes per address) sees real client addresses |
| `SILO_IMAGE_JOBS` | `3` | How many artwork thumbnails ffmpeg makes at once |
| `SILO_CACHE_MAX_MB` | `4096` | Size cap for generated thumbnails, previews and subtitles in `/config/cache` |
| `SILO_HLS_MAX_HEIGHT` | `1080` | Highest quality the adaptive stream offers. Lower it (e.g. `720`) on a weak CPU |
| `SILO_FFMPEG` / `SILO_FFPROBE` | from `PATH` | Paths to ffmpeg and ffprobe. Without them or a system copy, Silo uses the static builds from the optional npm packages |

### Setting up without a browser

For servers set up from a hosting panel or a script, these variables do the first-run steps on start. Each step only adds what is missing, so they can stay set:

| Variable | |
| --- | --- |
| `SILO_ADMIN_USERNAME` / `SILO_ADMIN_PASSWORD` | Create this admin if the server has no accounts yet |
| `SILO_SEED_MEDIA` | A folder with `movies/`, `shows/` and/or `music/` inside. Each becomes a library |
| `SILO_SEED_DEMO` | `1` fills `SILO_SEED_MEDIA` with generated test videos and songs first (`npm run demo:media`, about 3 minutes, once) |
| `SILO_SEED_USERNAME` / `SILO_SEED_PASSWORD` | A regular account that only sees those libraries, e.g. for Roku's app reviewers. Its password follows the variable |

### YouTube channels

Dashboard › **YouTube** › *Add channels*: type a channel's name and pick it from the results, or paste any YouTube link (the channel, one of its videos, a playlist). *Add many at once* takes a list of links or the `subscriptions.csv` from [Google Takeout](https://takeout.google.com).

Silo downloads each channel's newest videos (5 by default) into a TV library, one show per channel with a season per year, and looks for new uploads every 6 hours. When newer videos arrive, older ones are deleted to make room: first the ones watched at least 2 days ago, then the ones nobody has watched a week after they were downloaded. Both times are settings (0 unwatched days: never delete unwatched videos). Without newer videos nothing is deleted, and a video someone is in the middle of stays. Videos are saved as H.264/AAC MP4 up to 1080p when YouTube offers it, so every Silo app plays them directly, with the thumbnail, description, chapters and English subtitles.

Each channel has its own settings: how many videos to keep, quality (480p, 720p or 1080p, never more), *smaller files* (YouTube's AV1 or VP9 copy: the same resolution in less space, with no work for the server; devices that can't play those formats get a converted stream), a shortest length, words that titles must or must not have, finished live streams, and marking sponsor segments for a *Skip sponsor* button (from [SponsorBlock](https://sponsor.ajay.app)). *Videos* lists what a channel has: download an older one, retry one that failed, or delete one. Shorts and members-only videos are left out.

**Going easy on the services.** Silo asks each online service for one thing at a time, at a slow pace, with a daily limit, so a first scan of a very large library can take more than a day to find everything. When a service says "slow down", Silo leaves it alone for as long as it asks (longer each time it happens again, also after a restart) and then goes on by itself. YouTube videos are downloaded one by one with 15 to 30 seconds in between; if YouTube blocks the server, all channels wait at least two hours. The Dashboard says when something is taking a break.

**YouTube asks to sign in ("prove it isn't a bot").** YouTube sometimes does this to servers. It usually stops after some hours. If it doesn't, export your YouTube cookies from a browser as a `cookies.txt` file (see [yt-dlp's instructions](https://github.com/yt-dlp/yt-dlp/wiki/Extractors#exporting-youtube-cookies)) and save it as `youtube-cookies.txt` in Silo's data folder. That file signs in as you, so treat it like a password; a spare Google account is safer, because YouTube may restrict accounts used this way.

Silo uses [yt-dlp](https://github.com/yt-dlp/yt-dlp): it downloads the official build into `<data>/bin` the first time it's needed and updates it daily (YouTube changes often), and gives it Silo's own Node.js as the JavaScript runtime yt-dlp needs for YouTube.

| Variable | Default | |
| --- | --- | --- |
| `SILO_YOUTUBE_DIR` | `<data>/youtube` | Folder for the "YouTube" library Silo creates. With Docker, set it to `/media/youtube` and uncomment the `YOUTUBE_DIR` line in the stack file: the media drives are mounted read-only, so downloads need a folder of their own |
| `SILO_YOUTUBE_HOURS` | `6` | How often each channel is checked |
| `SILO_YOUTUBE_COOKIES` | `<data>/youtube-cookies.txt` | Cookies for YouTube, only needed when it asks the server to sign in |
| `SILO_YTDLP` | | Use this yt-dlp instead of Silo's own copy |
| `SILO_BACKUP` | `1` | Set to `0` to turn off daily backups |
| `SILO_BACKUP_KEEP` | `7` | How many daily backups to keep |
| `SILO_TONEMAP` | `1` | HDR video is converted to normal colours when it has to be transcoded. Set to `0` to skip this on a slow server (HDR then looks pale) |
| `SILO_UPDATE_CHECK` | `1` | Set to `0` to stop Silo checking GitHub for new versions |
| `SILO_WATCHTOWER_URL`, `SILO_WATCHTOWER_TOKEN` | | Docker only: lets **Update now** ask Watchtower to pull the new image (see Updates) |
| `SILO_SUPERVISED` | | Set to `1` when a service manager (systemd, pm2, your host) restarts Silo after it exits, so updates hand the restart to it |

## Running without Docker

Requires Node.js 22.13+ and ffmpeg/ffprobe on the `PATH`.

```sh
npm start           # http://localhost:8096
npm test            # unit + end-to-end tests (end-to-end needs ffmpeg)
```

On a host without ffmpeg, `npm install` adds static ffmpeg and ffprobe builds (optional dependencies), which Silo picks up by itself. Hosts that load the app through a wrapper, such as Hostinger's Node.js hosting, should start `src/start.js`, and keep `SILO_DATA_DIR` outside the deployed folder so redeploys don't reset the database.

### Demo or review server on Hostinger

The Roku store's test server (see [roku/STORE.md](roku/STORE.md)) can run on Hostinger Business or Cloud web hosting: a Node.js website deployed from this repository with Node 22, entry file `src/start.js`, no build script, and these environment variables:

```
SILO_DATA_DIR=/home/<user>/domains/<domain>/silo-data
SILO_SEED_MEDIA=/home/<user>/domains/<domain>/silo-data/media
SILO_SEED_DEMO=1
SILO_ADMIN_USERNAME=...   SILO_ADMIN_PASSWORD=...
SILO_SEED_USERNAME=...    SILO_SEED_PASSWORD=...
SILO_TRUST_PROXY=1
SILO_HLS_MAX_HEIGHT=720
SILO_MAX_TRANSCODES=1
```

The demo videos are H.264/AAC MP4s, so a Roku plays them directly without transcoding.

## How playback works

When you press play, the browser asks the server how to play the file:

1. **Direct play**: MP4/WebM files with H.264/VP9/AV1 video and AAC/MP3/Opus audio stream as-is with range requests. Seeking is instant.
2. **Remux**: H.264 in MKV/AVI/TS, or with AC3/DTS audio, keeps the video untouched and converts audio to AAC in a fragmented MP4. Very light on CPU.
3. **Adaptive stream (HLS)**: everything else (HEVC, 10-bit, MPEG-2, …) is re-encoded to H.264 in 6-second segments at several qualities (360p up to 1080p, never above the source). The player's **Auto** quality picks the best one your connection can keep up with and switches on the fly. Seeking anywhere is instant, even into parts that haven't been encoded yet: Silo starts encoding from that point. The encoder pauses once it is about a minute ahead of you and stops 90 seconds after you close the player, so idle streams cost nothing.
4. **Transcode**: a single progressive H.264 stream, used for a fixed quality you pick or as the fallback on browsers without HLS support.

If direct play fails in a particular browser, the player falls back to remux and then to transcoding automatically. Music that browsers can't play (WMA, APE, ALAC in some browsers) is converted to MP3.

Hovering the seek bar shows a thumbnail of that moment, so you can find a scene before jumping to it.

The 🔗 button in the player copies a signed stream link for VLC or another player. It works for 12 hours and only for that title. Cast devices use the same kind of link, so they don't need your sign-in. API clients can also pass `?api_key=<token>` (the token comes from `POST /api/login`).

## Subtitles and languages

Text subtitles (SRT, ASS, WebVTT, embedded or next to the file) are shown by the browser and cost nothing. Blu-ray (PGS) and DVD (VobSub) subtitles are pictures, so Silo draws them into the video while it converts it: picking one switches to the adaptive stream. That takes about as much CPU as any other transcode.

Under **Account → Playback** each user can choose a preferred audio language, a subtitle language, and when subtitles appear:

- **Only when the audio is in another language**: watch an English film in English with no subtitles, but a Japanese one with English subtitles.
- **Always**, **Only forced subtitles** (the default: signs and foreign-language lines) or **Never**.

The player picks those tracks when a video starts; you can still switch while watching. Files need language tags on their tracks (most rips have them) or a language code in the subtitle file name (`Movie.en.srt`).

## Player shortcuts

| Key | Does |
| --- | --- |
| Space / K | Play or pause |
| ← / → | Back 10 s / forward 30 s |
| G / H | Subtitles earlier / later |
| E | Episode list |
| J / L | Back / forward 10 s |
| ↑ / ↓ | Volume |
| 0–9 | Jump to 0%–90% |
| < / > | Slower / faster |
| C | Subtitles on/off |
| P | Picture in picture |
| S | Skip intro (when offered) |
| N | Next episode |
| F | Fullscreen |

Skip intro appears when a file has chapters named Intro, Opening, Recap or similar (many Blu-ray rips and files tagged with tools like MKVToolNix do). Silo reads chapters the first time you play a file, so existing libraries don't need a rescan.

## Lyrics

Press 🎤 in the music bar. Silo looks for a `.lrc` or `.txt` file with the same name as the song, then for lyrics embedded in the file's tags. Synced `.lrc` lyrics highlight the current line as the song plays, and clicking a line jumps there.

## Profiles and kids

Open **Profiles** at the bottom of the sidebar (or *Switch profile*), then **Manage profiles** to add up to 8 per account. Each profile keeps its own history, Continue watching, favorites, playlists and language settings. Profiles don't have passwords; anyone signed in to the account can switch between them, so give a profile a 4-digit PIN if it should stay private. Only the account's own (main) profile can add, change or delete profiles. Give the main profile a PIN if you share the account with kids, so they can't switch to it.

A **kids profile** shows movies and shows up to the age rating you pick (All ages, Kids, Teens, Adults). Music isn't filtered. Silo reads ratings from the `<mpaa>` or `<certification>` tag in `.nfo` files (US, UK, German FSK, Canadian, Australian and plain ages like `12` or `16+` are understood), and a show's episodes take the show's rating. Titles with no rating are hidden from kids profiles unless you tick *Also show movies and shows with no rating*. Admins can set or fix a rating with **✎ Edit → Age rating**. You can also limit a profile to some of the account's libraries.

Profiles never have admin rights. To manage the server, switch back to the main profile.

## Seasonal themes
Silo's colors and the little silo at the foot of the menu follow the seasons: winter from December, spring from March, summer from June, autumn from September. Halloween (from October 15) and Christmas (December 1 to 26) have their own look. Everyone can pick one theme, or Classic, under **Account › Theme** or in the TV app's Settings. On Home, snow, petals, fireflies or leaves move gently over the picture; the same places have a switch for it, and it stays off on devices set to reduce motion. **Dashboard › Settings › Seasons** swaps the seasons for the southern half of the world and turns the holidays off.

## Installing it as an app, and casting

Browsers only offer "Install app" / "Add to Home Screen" (and only allow casting from some devices) when the site is served over **HTTPS**. On your home network the easiest way is a reverse proxy with a certificate, such as Nginx Proxy Manager or Caddy (both run fine as Portainer stacks), or Tailscale's `tailscale serve`. Over plain `http://192.168.x.x:8096` everything else still works.

Folder watching relies on the OS reporting file changes. That works for local and USB drives on Linux. Network shares (SMB/NFS) often don't report changes; for those Silo falls back to the hourly scan. Very large libraries on Linux can hit the inotify limit; raise it on the host with `sysctl fs.inotify.max_user_watches=524288`.

## Updates

Silo checks GitHub for a new release twice a day. When one is out, admins see **Update** next to Dashboard in the menu and a notice on the Dashboard; **Dashboard → Settings → Updates** shows what's new. Your libraries, users and watch history are never touched by an update.

- **Without Docker** (a download, a hosting panel, systemd): **Update now** downloads the release, checks its SHA-256 checksum, replaces Silo's program files (the old ones stay in `.update-backup`, and it rolls back if anything fails) and restarts. If a service manager runs Silo, set `SILO_SUPERVISED=1` so it does the restart.
- **From a git checkout:** **Update now** checks out the new release tag and restarts. It refuses if you've changed files locally.
- **Docker / Portainer:** a container is updated by pulling the new image. In Portainer: *Stacks › Silo › Update the stack* with *Re-pull image* on. With Compose: `docker compose pull && docker compose up -d` (or `git pull && docker compose up -d --build` to build it yourself). For one-click updates from the Dashboard, uncomment the `watchtower` service at the bottom of the stack file and set `WATCHTOWER_TOKEN` to a long random password. It uses [nickfedor/watchtower](https://github.com/nicholas-fedor/watchtower), the maintained fork (the original stopped in 2025 and doesn't work with Docker 29), and only updates containers labelled for it, which here is just Silo.

**Publishing a release:** set `"version"` in package.json, commit, then tag and push (`git tag v0.10.0 && git push origin v0.10.0`). Or, in the browser: *Releases › Draft a new release*, type the new tag, and publish; the package is attached a few minutes later. The Release workflow runs the tests, packages `silo-<version>.tar.gz` with its checksum and publishes the GitHub release; the Docker workflow publishes the matching image.

## Backups

Everything Silo knows (users, libraries, watch progress, playlists) lives in one SQLite file, `/config/silo.db`. Silo copies it to `/config/backups` once a day (keeping the last 7) and again right before every update from the Dashboard. **Dashboard → Settings → Backups** lists them, with **Back up now** and a download button. They sit on the same drive as Silo, so keep a downloaded copy somewhere else too.

To restore, stop Silo, delete `silo.db`, `silo.db-wal` and `silo.db-shm` from the config folder, put the backup there renamed to `silo.db`, and start it again. Artwork and thumbnails are rebuilt on their own.

## Using it on a phone

In the player, tap once to show or hide the controls, and double-tap the left or right side of the picture to jump back or forward 10 seconds. "Add to Home Screen" installs Silo like an app (needs HTTPS, see above).

## Watching on a Roku

The Roku app lives in [`roku/`](roku/README.md), with step-by-step install instructions. In short: turn on developer mode on the Roku (Home ×3, Up ×2, Right, Left, Right, Left, Right), open the Roku's address in a browser, upload `silo-roku.zip`, then type your server's address on the TV and enter the code it shows under **Account → Enter a TV code**. TVs signed in to your account are listed under **Account → TVs and devices**, where you can sign one out. Seek thumbnails for TVs (Roku BIF files) are made the first time a title plays on a TV, in a fast keyframe-only pass, and kept in `/config/cache/trickplay`. [roku/STORE.md](roku/STORE.md) covers publishing to the Roku Channel Store.

## Performance

Library pages are built from a handful of indexed queries no matter how many posters they show, API responses and the web app's files are compressed (Brotli or gzip), and artwork is resized once and cached in `/config/cache`. That cache is capped at `SILO_CACHE_MAX_MB` (default 4096): the least recently used thumbnails and previews are removed hourly once it's full, and **Dashboard → Settings → Storage** shows its size with a Clear button per kind. On a test library of 5,000 movies, 300 shows and 14,000 songs, every page answers in under about 15 ms and a 120-poster page is about 1–2 KB over the wire.

## Security notes

- Put Silo behind a reverse proxy with HTTPS (Caddy, Nginx Proxy Manager, Traefik) if you expose it to the internet. Session cookies get the `Secure` flag automatically when the proxy sends `X-Forwarded-Proto: https`.
- Media folders are mounted read-only. Silo never writes to your drives; artwork and subtitle caches live in `/config`.
- Only admins can add libraries, browse server folders, or manage users.

## Not in this version yet

Native phone apps, Apple TV / Android TV / Fire TV apps, and DLNA. The API is plain JSON under `/api` (the Roku app shows how a device client signs in and plays), so clients can be added later.

## Third-party code

The player loads [hls.js](https://github.com/video-dev/hls.js) (light build, Apache-2.0) from `public/vendor/`, with its license alongside. Titles use the [Archivo](https://github.com/Omnibus-Type/Archivo) typeface (SIL Open Font License), in `public/fonts/` with its license. Everything else is Silo's own code and Node.js built-ins.
