# Silo for Google TV

An Android TV / Google TV app for Silo, written in Kotlin with Compose for TV and Media3 ExoPlayer.

- Connect to your server by address, then sign in with a code typed on your phone (`/#/link`) or with a username and password
- *Who's watching?* for accounts with several profiles, with PINs
- Home (Continue watching, Next up, Favorites, Latest), every library with sorting, details pages with seasons and episodes, albums, search
- Playback: direct play when the TV can decode the file (checked against the TV's own decoders, including HEVC, 10-bit, AV1, AC3/E-AC3 passthrough), otherwise the server's adaptive HLS stream. Resume, subtitles and audio tracks that follow your language settings, Skip intro / Skip recap from chapters, Up next with a countdown, and watch progress saved to the server
- In the player: an episode list, subtitle size, background and timing, and tracks and speed that carry over to the next episode. Up next can wait for you (Settings), and after three episodes in a row it asks if you're still watching
- *More like this* and genre buttons on details pages, *Surprise me* in libraries, and the order you last picked in each one
- Music: play an album or a song with cover art

## Installing and updating

Every push to main that changes `androidtv/` (or *Run workflow* on the Actions page) builds an APK, tries it on an Android TV emulator and publishes it as the **androidtv-latest** pre-release:

`https://github.com/zacadieux/silo/releases/download/androidtv-latest/silo-googletv.apk`

**The first time**, on the TV: install **Downloader** (by AFTVnews) from the Play Store, allow it to install apps when asked, and enter the link above. Or with a computer: turn on Developer options and Network debugging on the TV, then `adb connect <tv-ip>` and `adb install -r silo-googletv.apk`.

**After that the app updates itself.** It looks for a newer build when Home opens. *Update* appears in the menu, and Settings › *Update now* downloads and installs it. The first time, Android asks you to allow Silo to install apps. The app reads `version.json` next to the APK, checks the download's SHA-256, and Android only installs it when it has the same signing key.

Put what's new for people in `whatsnew.txt` before pushing; the app shows it.

## Release key

Create a key once and keep it safe; every update must be signed with it.

```sh
keytool -genkeypair -v -keystore silo.keystore -alias silo -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 silo.keystore   # paste into the secret below
```

Add these repository secrets (Settings > Secrets and variables > Actions): `SILO_KEYSTORE_B64` and `SILO_KEYSTORE_PASSWORD`.

## Building locally

Needs JDK 17+ and the Android SDK (`ANDROID_HOME`).

```sh
cd androidtv
./gradlew assembleRelease     # app/build/outputs/apk/release/app-release.apk
```

## Tests

The workflow also runs `ci/e2e.sh` on an Android TV emulator against a Silo server filled with the demo media: it signs in with a TV code, opens Home, a movie, a show and an episode, plays them, skips the intro and waits for Up next. The screenshots are published as the **androidtv-e2e** pre-release.
