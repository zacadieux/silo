# Publishing Silo to the Roku Channel Store

The app is ready for Roku's certification checks (details below). Getting it into the store is done on Roku's side, in four parts: **sign the package on a Roku**, **set up a test server Roku's reviewers can reach**, **fill in the listing on the Developer Dashboard**, and **submit**. Start with a **beta** if you want to try the store version on your own TVs first: betas skip certification, take up to 20 testers and last 120 days.

## 1. Sign the package (once per release, on any Roku in developer mode)

The store only takes packages signed on a Roku. You need the Roku's IP address and the developer password you chose when turning on developer mode (see [README.md](README.md)).

```sh
cd roku
export ROKU_IP=192.168.1.50 ROKU_PASS=your-dev-password

./build.sh genkey                  # first time only
```

`genkey` prints a **Password** and a **DevID**. Keep both somewhere safe, along with the first `.pkg` you make: every future update must be signed with the same key, and if the Roku is reset you restore the key with `./build.sh rekey that.pkg`. Losing it means publishing a brand-new app.

```sh
export ROKU_SIGN_PASS=the-password-genkey-printed
./build.sh package                 # -> dist/silo-roku-1.0.1.pkg
```

`package` builds the **store version** (see "What's different in the store build" below), installs it, signs it on the Roku and downloads the `.pkg`. Without a terminal you can do the same by hand: `telnet <roku-ip> 8080` then `genkey`; upload the zip from `./build.sh store` at `http://<roku-ip>`; then open **Packager** on that page, enter *Silo/1.0.1* and the genkey password, and download the package.

Before each new upload, raise the version in `manifest` (`build_version`, or `minor_version` for bigger releases).

## 2. A test server for the reviewers

Roku tests every sign-in app with a working account, from their own network. Silo runs on your server, so give them one they can reach:

- A Silo server on the internet over **HTTPS with a real certificate** (a reverse proxy such as Caddy or Nginx Proxy Manager, or a Cloudflare Tunnel). Plain `http://` to a home IP won't work for them.
- A **separate account** for Roku (Dashboard → Users), limited to one test library. Don't give them your own.
- A small library of videos you're allowed to share, such as Blender's open movies (*Big Buck Bunny*, *Sintel*, *Tears of Steel*), a public-domain film, and a few songs under a Creative Commons license. Include one title over 15 minutes, one with subtitles, and a show with two episodes, so they can check resume, captions, seek thumbnails and Up next.
- Keep it running until the app is published (and for later updates).

Play each test title once on your own Roku first, so its seek thumbnails are already made.

## 3. Fill in the Developer Dashboard

At [developer.roku.com](https://developer.roku.com), signed in with your developer account: **Manage apps → Add app**.

| Section | What to enter |
| --- | --- |
| App name | `Silo` (up to 30 characters; can't contain "Roku") |
| App type | Video |
| Monetization | Free |
| Do customers sign in to your app? | **Yes** |
| Privacy policy URL | `https://github.com/zacadieux/silo/blob/main/roku/PRIVACY.md` (live once the Roku pull request is merged) |
| Terms URL | The repository's license or README link, or your own page |
| Support URL / email / phone | E.g. `https://github.com/zacadieux/silo/issues` and an email you check |
| Made for kids | No |
| Category | Movies & TV (or the closest one offered for media players) |
| Age rating | Pick the rating the form asks for; the app has no content of its own |
| App poster | `images/icon_focus_fhd.png` (540x405) |
| Screenshots | Up to six at 1920x1080. With the app open on your TV: `./build.sh screenshot home`, `... details`, `... player` and so on save them to `dist/` |
| Package | `dist/silo-roku-1.0.1.pkg`. Minimum firmware 11.0; if the dashboard says `rsg_version=1.3` needs newer firmware, use what it suggests |
| Test credentials | Username and password of the reviewer account. Put the **server address** in the description field, e.g. "On the first screen enter https://demo.example.com, then Sign in with this account." |
| Deep linking | One entry per type, with real IDs from the test server (the number at the end of a title's web address, `#/item/123`): **movie** (plays it), **episode** (plays it), **series** (opens the show). Set *Valid until* to indefinitely |

**On-device description (300 characters max):**

> Watch your own movies, shows and music from a Silo media server on your TV. Pick up where you left off, choose subtitles and audio, and keep each person's history separate with profiles. Requires a Silo server you run at home.

**Online description (1,500 characters max):**

> Silo is a free, self-hosted media server for your own movies, TV shows and music. This app plays your Silo library on your Roku.
>
> • Browse Home, Continue watching, Next up, favorites and the newest additions, or each library with sorting and filters.
> • Profiles with optional PINs, and kids profiles that only show titles within the age rating you set.
> • Files your Roku can play stream as they are with instant seeking; everything else is converted by your server on the fly, adapting to your connection.
> • Resume where you left off on any device, subtitles and audio tracks in your preferred languages, Skip intro, seek thumbnails, and the next episode starts on its own.
> • Music keeps playing while you browse.
>
> Silo for Roku doesn't include any content. You need a Silo server (free and open source) with your own media, reachable from your Roku. The app sends nothing to anyone but your server.

**Release notes:** "First release."

## 4. Submit

Upload the package, run **Static Analysis** (errors must be fixed, warnings are fine) and, if offered, **App Behavior Analysis**. Pick a publish date (no Fridays or weekends; earliest is two business days out), tick the two confirmations and submit. Roku replies within about a week. Code updates go through certification again; you can roll back for four days after publishing.

## Static Analysis notes (fixed in 1.0.1)

Roku's first Static Analysis run on 1.0.0 flagged these; 1.0.1 addresses each one:

| Finding | Fix |
| --- | --- |
| Authenticated apps must call `getUserData` for the email (error, RP 2.1 / 4.1) | **Sign in** first shows Roku's "share your email?" screen; if accepted, the email fills in the username field, which can still be edited |
| `rsg_version=1.3` required (error) | Set in `manifest` |
| `InitClientCertificates()` deprecated | Removed; HTTPS uses Roku's certificate bundle |
| `subtitle`, `mm_icon_side_sd` deprecated | Removed from `manifest` |
| Memory monitoring APIs unused | `roAppMemoryMonitor` and low-memory events are on; on a warning the app frees hidden screens |
| `AppDialogInitiate` / `AppDialogComplete` beacons | Fired around the server, sign-in and profile screens shown before Home, followed by `AppLaunchComplete` |
| Customer Account Requirement without Partner Payouts (warning) | Dashboard setting, see below |

**Customer Account Requirement / Partner Payouts.** This is a warning, not an error, so it doesn't block certification. It appears because the app says customers sign in (which is correct and required). Roku expects accounts that ask for sign-in to be enrolled in the Partner Payouts program, which is free: in the Developer Dashboard open **Partner Payouts** (or *Account → Payouts*) and complete the tax and bank details. If you'd rather not, leave it; the warning stays but submission still works.

## What's in place for certification

| Roku rule | How Silo handles it |
| --- | --- |
| 2.2 Sign-in on the device | The store build signs in with username and password on the TV (voice keyboard). Linking with a code from the web is turned off there |
| 3.2 Launch within 15 s, AppLaunchComplete beacon | Fired when the first screen (Home, sign-in or profiles) is shown |
| 3.4 Loading indicators | "Loading..." while a video starts, Roku's own spinner while buffering |
| 3.7 Size under 4 MB | About 0.3 MB |
| 4.1 Updates keep you signed in | Server and sign-in are kept in the Roku's app storage |
| 4.4 `*` is Roku's during playback | Roku's own menu stays on `*`. Silo's audio and subtitle menu is on Down |
| 4.5 Screensaver | Not overridden |
| 4.6 Back | Goes back one screen; on Home asks once, then exits |
| 4.7 Seek thumbnails for videos over 15 minutes | The server makes Roku BIF thumbnails (every 10 s) the first time a title plays on a TV |
| 4.8 Captions follow the TV's caption setting | Silo picks the subtitle track from the profile's languages, but captions show only when the TV's captions are on, unless you pick a track in Silo's menu |
| 4.9 Instant replay 10 to 25 s | 15 seconds |
| 4.10 Bookmarks for 30+ days | Watch progress is kept on the server with no time limit |
| 4.12 Voice keyboards for passwords and PINs | Roku's standard keyboard and PIN dialogs |
| 5.1 / 5.2 Deep linking and Direct to Play | `contentId` + `mediaType` at launch and while running: movie and episode play, series/season open the title |
| 6.1 Version | 1.0.1 in `manifest`; raise it for every upload |
| 6.4 Splash and artwork | FHD and HD splash screens, opaque artwork |

## Things to check with Roku

- **Rule 4.3, Roku Event Dispatcher**, is written for subscription services. Silo is free, so it shouldn't apply, but ask Roku partner support if the review raises it.
- **Content availability on every model (3.1).** Silo converts anything a model can't play, so every title plays everywhere. 4K files direct play only on 4K models.
- **The app is only a client.** Say so in the listing (the descriptions above do), so reviewers don't expect a catalog of their own.

## What's different in the store build

`./build.sh store` and `./build.sh package` set `STORE=true` in the manifest. The only difference is sign-in: no 6-letter code, just username and password on the TV. Sideloaded builds (`./build.sh`, `./build.sh install`) keep the code option.

## Sign-in and sign-out scripts (App Behavior Analysis)

Roku's test robot signs in with `rasp/silo-sign-in.rasp` and out with `rasp/silo-sign-out.rasp`.
Upload them under the app's **Sign in script** and **Sign out script** in the dashboard.

Before uploading:
- Replace `https://YOUR-PUBLIC-SILO-ADDRESS` in the sign-in script with a Silo address that Roku's lab can reach
  over the internet (a LAN address like 192.168.x.x won't work). Use https if you can.
- Enter the test account under **Test Credentials**. The robot swaps `script-login` and `script-password` for them;
  never put the real username or password in the script.
- Give the test account a single profile, so sign-in lands on Home instead of the profile picker.

What the steps rely on (keep these true when changing the app):
- First launch shows the server screen with one button, and the address box starts empty.
- On every keyboard, OK is the last button, so ten presses of Down always land on it.
- The store build's sign-in screen has **Sign in** first, then Roku's share-email screen (OK continues either way).
- Home opens on the libraries row and Settings is its last tile; **Sign out of this TV** is the first Settings item
  and **Sign out** is the first button of its confirmation.

If the dashboard rejects the files, record the same steps in the Roku Remote Tool
(Add new script, then Export scripts) and upload its export instead.
