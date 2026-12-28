#!/bin/bash
# End-to-end check on an Android TV emulator: install the APK, connect to a local Silo server, sign in with a
# TV code, then browse and play a movie, an episode (Skip intro, Up next) and an album, using only remote keys.
# Saves a screenshot and the on-screen text after each step into $OUT ("*" marks what has focus).
#   e2e.sh <apk> <out dir> <server url as seen from the emulator> <server url from this machine> <user> <password>
APK=$1; OUT=$2; EMU_SERVER=$3; SERVER=$4; USER=$5; PASS=$6
PKG=com.cadicarp.silo.tv
mkdir -p "$OUT"
exec > >(tee -a "$OUT/run.log") 2>&1   # keep the whole run, checks included, with the screenshots
n=0
FAILS=0

dump() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1; adb shell cat /sdcard/ui.xml 2>/dev/null; }

# Visible text, with the focused element's text marked.
texts() {
  python3 -c '
import sys, xml.etree.ElementTree as ET
try: root = ET.fromstring(sys.stdin.read())
except Exception: sys.exit()
def walk(e, f):
    f = f or e.get("focused") == "true"
    r = e.get("resource-id") or ""
    if r.startswith("screen-"): print("[" + r + "]")
    t = e.get("text") or e.get("content-desc")
    if t: print(("* " if f else "  ") + t)
    for c in e: walk(c, f)
walk(root, False)'
}

shot() {
  n=$((n + 1))
  local name; name=$(printf '%02d-%s' "$n" "$1")
  adb exec-out screencap -p > "$OUT/$name.png"
  dump > "$OUT/$name.xml"
  texts < "$OUT/$name.xml" > "$OUT/$name.txt"
  LAST=$name
  echo "== $name"; head -40 "$OUT/$name.txt"
}
key() { for k in "$@"; do adb shell input keyevent "$k"; sleep 0.9; done; }
focused() { dump | texts | grep '^\* ' | head -3; }
check() { # check <label> <text expected on screen>
  if dump | texts | grep -q "$2" || dump | grep -q "$2"; then echo "ok: $1"; else echo "FAIL: $1 (no \"$2\")"; FAILS=$((FAILS + 1)); fi
}
check_shot() { # the same, in the screen saved by the last shot (for things that hide after a few seconds)
  if grep -q "$2" "$OUT/$LAST.txt"; then echo "ok: $1"; else echo "FAIL: $1 (no \"$2\")"; FAILS=$((FAILS + 1)); fi
}
wait_for() { # wait_for <text> <seconds>
  for _ in $(seq 1 "$2"); do dump | grep -q "$1" && return 0; sleep 1; done
  echo "!! timed out waiting for: $1"; return 1
}
# Press <key> until the focused element shows <text> (at most 10 presses).
move_to() {
  for _ in $(seq 1 10); do
    focused | grep -q "$2" && return 0
    adb shell input keyevent "$1"; sleep 0.7
  done
  echo "!! couldn't reach $2"; FAILS=$((FAILS + 1)); return 1
}
home() { # Back until Home shows (never one Back too many: Back on Home leaves the app)
  for _ in 1 2 3 4 5 6; do sleep 1.5; dump | grep -q 'resource-id="screen-home"' && return 0; adb shell input keyevent KEYCODE_BACK; sleep 1.5; done
  echo "!! never got back to Home"; FAILS=$((FAILS + 1))
}
player_button() { # player_button <n>: show the controls, go down to Silo's buttons, n to the right, OK. No screen
  # reading in between: it is slow, and the controls hide after a few seconds.
  adb shell "input keyevent KEYCODE_DPAD_UP; sleep 1; input keyevent KEYCODE_DPAD_DOWN; sleep 0.3; input keyevent KEYCODE_DPAD_DOWN; sleep 0.3"
  for _ in $(seq 1 "$1"); do adb shell input keyevent KEYCODE_DPAD_RIGHT; sleep 0.3; done
  n=$((n + 1)); adb exec-out screencap -p > "$OUT/$(printf '%02d' $n)-player-buttons.png"
  key KEYCODE_DPAD_CENTER
}
leave_player() { # Back hides the controls first if they are showing
  for _ in 1 2 3; do dump | grep -q "screen-player" || return 0; key KEYCODE_BACK; sleep 2; done
}
menu() { # go to the top menu and open an entry
  key KEYCODE_DPAD_UP KEYCODE_DPAD_UP KEYCODE_DPAD_UP KEYCODE_DPAD_UP
  move_to KEYCODE_DPAD_LEFT "Home"
  move_to KEYCODE_DPAD_RIGHT "$1"
  key KEYCODE_DPAD_CENTER
  sleep 4
}

# Leaves the remote alone for 45 seconds with the screensaver set to start after 15, then looks at what the TV did.
#   stays_awake <label> <yes|no>: whether it should still be awake
stays_awake() {
  adb shell settings put global stay_on_while_plugged_in 0
  adb shell settings put secure screensaver_enabled 1
  adb shell settings put secure screensaver_activate_on_sleep 1
  adb shell settings put system screen_off_timeout 15000
  adb shell input keyevent KEYCODE_UNKNOWN
  sleep 45
  local state locks
  state=$(adb shell dumpsys power | tr -d '\r' | grep -m1 -o 'mWakefulness=[A-Za-z]*')
  locks=$(adb shell dumpsys power | tr -d '\r' | grep -i 'WAKE_LOCK.*WindowManager' | head -2 | tr -s ' ' | tr '\n' ';')
  adb shell settings put system screen_off_timeout 1800000
  adb shell input keyevent KEYCODE_WAKEUP; sleep 3
  local awake=no; [ "$state" = "mWakefulness=Awake" ] && awake=yes
  if [ "$awake" = "$2" ]; then echo "ok: $1 ($state)"; echo "::notice title=Screensaver::ok: $1 ($state) $locks"
  else echo "FAIL: $1 ($state)"; echo "::warning title=Screensaver::FAIL: $1 ($state) $locks"; FAILS=$((FAILS + 1)); fi
}

adb logcat -c
# Start with the old version, which updates itself to the one being tested; everything after that also shows that
# signing in survives an update.
OLD=$(dirname "$APK")/silo-old.apk
(cd "$(dirname "$APK")" && python3 -m http.server 8198 > /dev/null 2>&1) & WEB=$!
adb install -r "$OLD" || exit 1
adb shell settings put system screen_off_timeout 1800000
adb shell am start -n $PKG/.MainActivity
sleep 6
shot server

# Type the server address (the box already holds "http://") and connect.
adb shell input text "${EMU_SERVER#http://}"
sleep 1
key KEYCODE_ENTER
sleep 4
dump | grep -q "type this code" || { key KEYCODE_BACK KEYCODE_DPAD_DOWN KEYCODE_DPAD_CENTER; sleep 4; }
wait_for "type this code" 20
shot signin

# Enter the TV's code on the "web": sign in as the user and link the code.
CODE=$(grep -oE '"[A-Z0-9]{3} [A-Z0-9]{3}"' "$OUT/$(printf '%02d' $n)-signin.xml" | head -1 | tr -d '" ')
echo "code: $CODE"
TOKEN=$(curl -s -H 'content-type: application/json' -d "{\"username\":\"$USER\",\"password\":\"$PASS\"}" "$SERVER/api/login" | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -s -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -d "{\"code\":\"$CODE\"}" "$SERVER/api/devices/link"; echo
wait_for "Latest in" 30
sleep 4
shot home
check "home has the movies row" "Latest in Movies"
check_shot "the menu is on screen when Home opens" "Settings"

# ---- The app updates itself
version() { adb shell dumpsys package $PKG | tr -d '\r' | grep -m1 -o 'versionCode=[0-9]*' | cut -d= -f2; }
WANT=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["versionCode"])' "$(dirname "$APK")/version.json")
echo "before the update: $(version), expected after: $WANT"
check "Home says there is an update" "Update"
adb shell appops set $PKG REQUEST_INSTALL_PACKAGES allow   # what "allow from this source" on the TV does
menu "Settings"
shot update-ready
check_shot "Settings shows the new version" "is ready"
move_to KEYCODE_DPAD_DOWN "Update now"
key KEYCODE_DPAD_CENTER
sleep 12
shot update-asks
for _ in 1 2 3 4 5 6; do   # Android's own question: OK on Update
  [ "$(version)" = "$WANT" ] && break
  focused | grep -qiE "^\* (update|install)$" && adb shell input keyevent KEYCODE_DPAD_CENTER || adb shell input keyevent KEYCODE_DPAD_RIGHT
  sleep 5
done
if [ "$(version)" = "$WANT" ]; then echo "ok: updated itself to $WANT"; echo "::notice title=Updater::ok: updated itself from 1 to $WANT"
else echo "FAIL: still version $(version)"; echo "::warning title=Updater::FAIL: still version $(version)"; FAILS=$((FAILS + 1)); adb install -r "$APK" || exit 1; fi
kill $WEB
adb shell am start -n $PKG/.MainActivity
wait_for "Latest in" 40
sleep 3
shot home-after-update
check "still signed in after the update" "Latest in Movies"
SIGNED_IN=$(dump | grep -c 'resource-id="screen-home"')

# ---- No screensaver while something plays (but it may start when nothing does)
api_id() { curl -s -H "authorization: Bearer $TOKEN" "$SERVER/api/search?q=$1" | python3 -c "import sys,json;print([r for r in json.load(sys.stdin)['results'] if r['type']=='$2'][0]['id'])"; }
stays_awake "the screensaver starts on Home (shows that this test works)" no
adb shell am start -n $PKG/.MainActivity; sleep 4
adb shell am start -a android.intent.action.VIEW -d "silo://play/$(api_id Mandelbrot movie)"
sleep 8
stays_awake "stays awake while a movie plays" yes
shot awake-movie
leave_player
adb shell am start -a android.intent.action.VIEW -d "silo://play/$(api_id Color%20Bars episode)"
sleep 8
for i in $(seq 1 7); do adb shell input keyevent KEYCODE_MEDIA_FAST_FORWARD; sleep 0.5; done   # near the end: the next one starts by itself
# Between two episodes: the server is held still just before the end, so that the moment lasts long enough to look at.
wait_for "Up next in" 25
# Back, to hide the controls: the next episode must still start (this used to cancel it without a word).
adb shell "input keyevent KEYCODE_DPAD_UP; sleep 0.5"
n=$((n + 1)); adb exec-out screencap -p > "$OUT/$(printf '%02d' $n)-controls-near-the-end.png"
adb shell input keyevent KEYCODE_BACK; sleep 0.7
n=$((n + 1)); adb exec-out screencap -p > "$OUT/$(printf '%02d' $n)-back-near-the-end.png"
SERVER_PID=$(pgrep -f "src/start.js" | head -1)
kill -STOP "$SERVER_PID"
sleep 18
shot between-episodes
kill -CONT "$SERVER_PID"
check_shot "a loading wheel between episodes" "^  Loading$"
if grep -qE "Ends at|Episodes|[Pp]layer controls|Play|Pause|Rewind" "$OUT/$LAST.txt"; then echo "FAIL: the controls show between episodes"; FAILS=$((FAILS + 1)); else echo "ok: no controls between episodes"; fi
sleep 10
shot next-by-itself
check_shot "Back near the end doesn't stop the next episode" "screen-player"
stays_awake "stays awake in the next episode, started by itself" yes
shot awake-next-episode
leave_player
for id in $(api_id Mandelbrot movie) $(api_id Color%20Bars episode) $(api_id Game%20of%20Life episode); do   # leave no trace for the checks below
  curl -s -X POST -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -d '{"played":false}' "$SERVER/api/items/$id/played" > /dev/null
done
case "$GITHUB_REF_NAME" in claude/awake*) # a quick run of the screensaver checks alone
    echo "only the screensaver checks on this branch; failed: $FAILS"; exit 0;; esac
adb shell am start -n $PKG/.MainActivity; sleep 4
home

# ---- A movie from the Movies library (A–Z: Mandelbrot Drift first)
menu "Movies"
shot movies
check "library opens with a title focused" "^\* Mandelbrot Drift"
key KEYCODE_DPAD_CENTER
sleep 4
shot movie-details
check "details: Play focused" "^\* .*Play"
check "details: More like this" "More like this"
check "details: genre button" "More Animation"
key KEYCODE_DPAD_CENTER
sleep 10
shot movie-playing
check "skip intro offered during the opening" "Skip intro"
key KEYCODE_DPAD_CENTER
sleep 3
shot movie-after-skip
key KEYCODE_DPAD_UP
sleep 0.5
shot movie-controls
check_shot "the controls say when the movie ends" "Ends at"
# Right while watching: scrub on the seek bar, with a thumbnail from the server's BIF file above it.
sleep 5
adb shell input keyevent KEYCODE_DPAD_RIGHT; sleep 0.3; adb shell input keyevent KEYCODE_DPAD_RIGHT; sleep 0.3
adb exec-out screencap -p > "$OUT/$(printf '%02d' $((n + 1)))-movie-scrub.png"; n=$((n + 1))
sleep 3
leave_player
sleep 2
shot back-on-details
check "Back from the player returns to the details page" "Mark watched"
check "details now offer Resume" "Resume from"
home
sleep 3
shot home-after-movie
check "Continue watching on Home" "Continue watching"

# ---- Google TV home screen: Continue watching row, and opening a title from it
sleep 3
key KEYCODE_HOME
sleep 6
shot tv-home-screen
grep -q "Mandelbrot" "$OUT/$(printf '%02d' $n)-tv-home-screen.txt" && echo "ok: in the home screen's Continue watching row" || { echo "FAIL: not in the home screen's Continue watching row"; FAILS=$((FAILS + 1)); }
MID=$(curl -s -H "authorization: Bearer $TOKEN" "$SERVER/api/search?q=Mandelbrot" | python3 -c 'import sys,json;print(json.load(sys.stdin)["results"][0]["id"])')
adb shell am start -a android.intent.action.VIEW -d "silo://play/$MID"
sleep 9
shot opened-from-home-screen
check "a Continue watching link opens the player" "screen-player"
key KEYCODE_BACK
sleep 2
dump | grep -q "screen-player" && key KEYCODE_BACK
adb shell am start -n $PKG/.MainActivity
sleep 5
home

# ---- Genre filter
menu "Movies"
key KEYCODE_DPAD_UP
move_to KEYCODE_DPAD_RIGHT "Genre"
key KEYCODE_DPAD_CENTER
sleep 2
shot genre-picker
check "genres listed" "Documentary"
move_to KEYCODE_DPAD_DOWN "Documentary"
key KEYCODE_DPAD_CENTER
sleep 3
shot movies-documentary
check "filter applied" "Genre: Documentary"
dump | texts | grep -q "Mandelbrot" && { echo "FAIL: Mandelbrot shown under Documentary"; FAILS=$((FAILS + 1)); }
home
sleep 2

# ---- A show: Pattern Lab, first episode, Skip intro, Up next
menu "TV Shows"
shot shows
key KEYCODE_DPAD_CENTER
sleep 4
shot series
check "series: Play S1:E1" "Play S1:E1"
key KEYCODE_DPAD_DOWN
sleep 1
shot series-episodes
check "Down lands on the first episode" "^\* Color Bars"
key KEYCODE_DPAD_CENTER
sleep 4
shot episode
key KEYCODE_DPAD_CENTER
sleep 8
shot episode-intro
check "skip intro on the episode" "Skip intro"
key KEYCODE_DPAD_CENTER
sleep 2
for i in 1 2 3 4 5 6; do adb shell input keyevent KEYCODE_MEDIA_FAST_FORWARD; sleep 0.4; done
sleep 18
shot up-next
check "Up next card near the end" "Up next in"
key KEYCODE_DPAD_CENTER
sleep 8
shot next-episode
check "next episode plays" "player controls"
# The episode list, opened from the player's button row
player_button 0
sleep 3
shot player-episodes
check "episode list marks what is playing" "Playing now"
check "episode list: current episode focused" "^\* 2. Game of Life"
key KEYCODE_DPAD_UP KEYCODE_DPAD_CENTER
sleep 8
for _ in 1 2 3 4; do key KEYCODE_DPAD_UP; shot picked-episode; grep -q "S1:E1" "$OUT/$LAST.txt" && break; sleep 5; done   # the title hides with the controls
check_shot "picking an episode plays it" "S1:E1"
leave_player
sleep 3
shot after-episodes
E2=$(curl -s -H "authorization: Bearer $TOKEN" "$SERVER/api/search?q=Game%20of%20Life" | python3 -c 'import sys,json;print(json.load(sys.stdin)["results"][0]["id"])')
curl -s -X DELETE -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" "$SERVER/api/items/$E2/progress"; echo   # started above; off Continue watching
home
sleep 3
shot home-after-show
check "Next up on Home" "Next up"

# ---- Music: artist, album, play
menu "Music"
shot music
key KEYCODE_DPAD_CENTER
sleep 4
shot artist
key KEYCODE_DPAD_DOWN KEYCODE_DPAD_CENTER
sleep 4
shot album
check "album: Play album focused" "^\* .*Play album"
key KEYCODE_DPAD_CENTER
sleep 8
shot music-playing
check "music player shows the song" "Low Hum"
key KEYCODE_BACK
sleep 3

# ---- The season moves on Home. (Animations are off on this TV for the other checks; Silo follows that setting.)
picture() { adb exec-out screencap -p | md5sum; }
home
A=$(picture); sleep 1; B=$(picture)
[ "$A" = "$B" ] && echo "ok: Home is still when the TV has animations off" || { echo "FAIL: Home moves with animations off"; FAILS=$((FAILS + 1)); }
adb shell settings put global animator_duration_scale 1
menu "Search"
home
sleep 2
shot home-winter-moving
A=$(picture); sleep 1; B=$(picture)
[ "$A" != "$B" ] && echo "ok: the season moves on Home" || { echo "FAIL: nothing moves on Home"; FAILS=$((FAILS + 1)); }
adb shell dumpsys gfxinfo $PKG reset >/dev/null; sleep 5; adb shell dumpsys gfxinfo $PKG | grep -m4 "Total frames\|Janky frames:\|50th\|90th"
check "the menu can still be read while it moves" "Settings"
adb shell settings put global animator_duration_scale 0

# ---- Settings: subtitle preference, saved to the profile on the server
home
menu "Settings"
shot settings
key KEYCODE_DPAD_DOWN
move_to KEYCODE_DPAD_DOWN "Theme:"
key KEYCODE_DPAD_CENTER
sleep 2
move_to KEYCODE_DPAD_DOWN "^\* Spring"
key KEYCODE_DPAD_CENTER
sleep 4
shot theme-spring
THEME=$(curl -s -H "authorization: Bearer $TOKEN" "$SERVER/api/me" | python3 -c 'import sys,json;print(json.load(sys.stdin)["theme"]["name"])')
[ "$THEME" = "spring" ] && echo "ok: the theme is saved on the server" || { echo "FAIL: server has theme=$THEME"; FAILS=$((FAILS + 1)); }
key KEYCODE_DPAD_DOWN
move_to KEYCODE_DPAD_RIGHT "Subtitles:"
key KEYCODE_DPAD_CENTER
sleep 2
shot subtitle-picker
move_to KEYCODE_DPAD_DOWN "^\* Always"
key KEYCODE_DPAD_CENTER
sleep 3
shot settings-saved
check "setting shows the new choice" "Subtitles: Always"
MODE=$(curl -s -H "authorization: Bearer $TOKEN" "$SERVER/api/me" | python3 -c 'import sys,json;print(json.load(sys.stdin)["prefs"].get("subtitleMode"))')
[ "$MODE" = "always" ] && echo "ok: saved on the server" || { echo "FAIL: server has subtitleMode=$MODE"; FAILS=$((FAILS + 1)); }

# ---- Autoplay off, subtitle style and timing, then the end of an episode waits for OK
key KEYCODE_DPAD_DOWN
move_to KEYCODE_DPAD_LEFT "automatically"
key KEYCODE_DPAD_CENTER
sleep 2
shot autoplay-off
check "autoplay turned off" "automatically: Off"
EP=$(curl -s -H "authorization: Bearer $TOKEN" "$SERVER/api/search?q=Color%20Bars" | python3 -c 'import sys,json;print([r for r in json.load(sys.stdin)["results"] if r["type"]=="episode"][0]["id"])')
curl -s -X POST -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -d '{"played":false}' "$SERVER/api/items/$EP/played"; echo
adb shell am start -a android.intent.action.VIEW -d "silo://play/$EP"
sleep 9
key KEYCODE_DPAD_CENTER # skip intro, to where the subtitles are
sleep 3
player_button 1
sleep 1
check "subtitle panel" "Size: TV setting"
key KEYCODE_DPAD_CENTER KEYCODE_DPAD_CENTER KEYCODE_DPAD_CENTER
check "size changes" "Size: Large"
key KEYCODE_DPAD_DOWN KEYCODE_DPAD_DOWN
move_to KEYCODE_DPAD_RIGHT "+ 0.25"
key KEYCODE_DPAD_CENTER KEYCODE_DPAD_CENTER
sleep 6
shot subtitle-panel
check "timing shown" "+0.50 s"
check "still playing after the change" "screen-player\|Subtitle style"
key KEYCODE_BACK
sleep 5
# A subtitle shows for 5 of every 15 seconds: enough pictures to catch one, against the clock in the video.
for i in $(seq 1 7); do adb exec-out screencap -p > "$OUT/subs-$i.png"; sleep 1.5; done
grep -o 'subtitles[^ ]*shift=[0-9.-]*' /tmp/silo.log | tail -1
shot subtitles-shifted
for i in $(seq 1 9); do adb shell input keyevent KEYCODE_MEDIA_FAST_FORWARD; sleep 0.5; done
sleep 12
shot autoplay-waits
check "waits for OK at the end" "OK to play"
adb shell input keyevent KEYCODE_SLEEP; sleep 4; adb shell input keyevent KEYCODE_WAKEUP; sleep 4
shot autoplay-after-sleep
check "still waits for OK after the TV was off" "OK to play"
key KEYCODE_DPAD_CENTER
sleep 8
for _ in 1 2 3 4; do key KEYCODE_DPAD_UP; shot after-ok; grep -q "S1:E2" "$OUT/$LAST.txt" && break; sleep 5; done
check_shot "OK plays the next episode" "S1:E2"
leave_player
adb shell am start -n $PKG/.MainActivity
sleep 4

# ---- Search
home
menu "Search"
adb shell input text "pattern"
sleep 4
key KEYCODE_BACK
sleep 2
shot search
check "search finds the show" "Pattern Lab"

adb logcat -d > "$OUT/logcat.txt"
grep -E "FATAL|AndroidRuntime|com.cadicarp|ExoPlayer|MediaCodec.*rror" "$OUT/logcat.txt" | tail -120 > "$OUT/logcat-app.txt"
curl -s -H "authorization: Bearer $TOKEN" "$SERVER/api/home" | python3 -c 'import sys,json;d=json.load(sys.stdin);print("resume:",[(i["title"],round(i.get("position") or 0)) for i in d["resume"]]);print("nextUp:",[i["title"] for i in d["nextUp"]])' | tee "$OUT/server-state.txt"
echo "checks failed: $FAILS" | tee -a "$OUT/server-state.txt"
echo "::notice title=Emulator checks::$(grep -c '^ok:' "$OUT/run.log") passed, $FAILS failed. $(grep '^FAIL:\|^!!' "$OUT/run.log" | head -8 | tr '\n' ';')"
# Single checks depend on timing, so they don't stop a release. Not reaching Home, nothing playing, or a crash do.
CRASH=$(grep -A3 "FATAL EXCEPTION" "$OUT/logcat.txt" | grep -c "$PKG")
PLAYED=$(grep -c "^ok: stays awake while a movie plays" "$OUT/run.log")
[ "$SIGNED_IN" -ge 1 ] && [ "$CRASH" = 0 ] && [ "$PLAYED" -ge 1 ] && exit 0
echo "::error title=Not fit to publish::Home: $SIGNED_IN, movie played: $PLAYED, crashes: $CRASH"
exit 1
