# Silo for Android TV and Google TV

A TV app for your Silo server. It runs on Google TV boxes (Chromecast with Google TV, onn, TiVo Stream), Android TV boxes (NVIDIA Shield, Xiaomi Mi Box), Android TVs (Sony, TCL, Hisense, Philips) and Fire TV.

It works the same way as the Roku app:

- **Server address**: type your server's IP, for example `192.168.1.20` (port 8096 is added for you).
- **Sign in with a code**: the TV shows a 6-letter code and a QR code. On your phone, scan the QR code or open `http://<server>:8096/#/link` (or Account > Enter a TV code) and type the code. You can also sign in with a username and password.
- **Who's watching?** Profiles with PINs and kids limits. Kids profiles only see titles their rating allows (the server enforces it).
- **Browse**: Home (Continue watching, Next up, latest per library, favorites), each library with sorting, show pages with seasons and episodes, music artists and albums, and Search.
- **Playback**: resumes where you left off, picks audio and subtitles from your profile's language choices, **Skip intro** when the file has intro or recap chapters, and **Up next** with a 10-second countdown at the end of an episode.
- **Music** keeps playing while you browse. Open it again from "♪ Now playing" in the top bar.

## Install it

The APK is built by GitHub Actions every time the app changes, and published here:

**https://github.com/zacadieux/silo/releases/download/androidtv-latest/silo-androidtv.apk**

### Option A: Downloader app (no computer needed)

1. On the TV box, open the **Google Play Store** (Fire TV: Amazon Appstore), search for **Downloader** by AFTVnews and install it.
2. Allow it to install apps:
   - **Google TV / Android TV 12+**: Settings > System > About > scroll to **Android TV OS build** and press OK on it 7 times until it says you are a developer. Then Settings > Apps > Security & restrictions > **Unknown sources** > turn on **Downloader**.
   - **Older Android TV**: Settings > Device Preferences > Security & restrictions > Unknown sources > turn on Downloader.
   - **Fire TV**: Settings > My Fire TV > Developer options > Install unknown apps > Downloader: On.
3. Open Downloader, type the link above into the address box and press **Go**. (Tip: you can make a short code for it at aftv.news so you don't have to type the whole thing.)
4. When it finishes downloading, press **Install**, then **Open**. Downloader then offers to delete the APK file; you can say yes.
5. Silo now shows up in your apps row. On Google TV it's under **Apps > See all apps**; you can move it to Favorites.

### Option B: adb from a computer

1. On the TV turn on Developer options (step 2 above), then Settings > System > Developer options > **USB debugging** (some boxes call it **Network debugging** or **ADB debugging**).
2. Find the TV's IP address under Settings > Network & Internet > your network.
3. On the computer, with [Android platform tools](https://developer.android.com/tools/releases/platform-tools) installed:

   ```sh
   adb connect 192.168.1.50:5555        # the TV's address; accept the prompt on the TV
   adb install -r silo-androidtv.apk
   ```

   On Android TV 11+ that only shows "Wireless debugging", pair first: Developer options > Wireless debugging > Pair device with pairing code, then `adb pair <ip>:<pair-port>` and `adb connect <ip>:<port>`.

### Updating

Install the newer APK the same way. It installs over the old one and keeps you signed in, because every build is signed with the same key (`app/sideload.keystore`). That key is deliberately public, so it only keeps updates working; it does not prove who built the APK.

## Using it

| Remote button | What it does |
| --- | --- |
| OK | Pause / play. When "Skip intro" shows (and the controls are hidden), skips it |
| ◀ / ▶ | Back 10 s / forward 30 s |
| ▲ | Skip intro or recap when it shows, otherwise shows the progress bar |
| ▼ or Menu | Audio and subtitles |
| Back | Hides the controls, then leaves the video |

- Picture subtitles (Blu-ray PGS, DVD) are marked **[image]**. Picking one makes the server draw them into the video, which needs a moment to restart.
- Files the box can't play as they are (for example DTS audio on a box without a decoder, or 4K on a 1080p box) are converted by the server with HLS automatically. Settings shows what this box plays directly.
- Settings has Switch profile, Sign out and Change server. This TV also appears in Silo's web app under Account > Devices, where you can sign it out.

## Building it yourself

Needs JDK 17 and the Android SDK (Android Studio installs both).

```sh
cd androidtv
./gradlew assembleRelease
# APK: app/build/outputs/apk/release/app-release.apk
```

To sign with your own key, set `SILO_KEYSTORE`, `SILO_KEYSTORE_PASSWORD`, `SILO_KEY_ALIAS` and `SILO_KEY_PASSWORD`. A build signed with another key can't install over one signed with the bundled key; uninstall the old app first.

The app is Kotlin with Jetpack Compose for TV and Media3 ExoPlayer (direct play of MKV/MP4 and HLS from the server). It talks to the same API as the Roku app: `/api/devices/pair` and `/poll` for the code sign-in, a bearer token after that, and `/api/items/:id/playback` with this box's codecs so the server decides between direct play and HLS.
