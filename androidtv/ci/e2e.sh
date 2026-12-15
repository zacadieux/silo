#!/bin/bash
# End-to-end check on an Android TV emulator: install the APK, connect to a local Silo server, sign in with a
# TV code, browse and play. Saves a screenshot and the on-screen text after each step into $OUT.
#   e2e.sh <apk> <out dir> <server url as seen from the emulator> <server url from this machine> <user> <password>
APK=$1; OUT=$2; EMU_SERVER=$3; SERVER=$4; USER=$5; PASS=$6
PKG=com.cadicarp.silo.tv
mkdir -p "$OUT"
n=0

shot() {
  n=$((n + 1))
  local name; name=$(printf '%02d-%s' "$n" "$1")
  adb exec-out screencap -p > "$OUT/$name.png"
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml "$OUT/$name.xml" >/dev/null 2>&1
  # The visible text, for a quick look without opening the picture.
  python3 - "$OUT/$name.xml" > "$OUT/$name.txt" 2>/dev/null <<'PY'
import sys, re
x = open(sys.argv[1], encoding='utf-8', errors='replace').read()
for m in re.finditer(r'<node [^>]*?text="([^"]*)"[^>]*?focused="(true|false)"', x):
    if m.group(1): print(('* ' if m.group(2) == 'true' else '  ') + m.group(1))
PY
  echo "== $name"; cat "$OUT/$name.txt" 2>/dev/null | head -40
}
key() { for k in "$@"; do adb shell input keyevent "$k"; sleep 0.8; done; }
wait_for() { # wait_for <text> <seconds>
  for _ in $(seq 1 "$2"); do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    adb shell cat /sdcard/ui.xml 2>/dev/null | grep -q "$1" && return 0
    sleep 1
  done
  echo "!! timed out waiting for: $1"; return 1
}

adb logcat -c
adb install -r "$APK" || exit 1
adb shell settings put system screen_off_timeout 1800000
adb shell am start -n $PKG/.MainActivity
sleep 6
shot server

# Type the server address (the box already holds "http://") and connect.
adb shell input text "${EMU_SERVER#http://}"
sleep 1
key KEYCODE_ENTER
sleep 4
if ! grep -q "type this code" <(adb shell uiautomator dump /sdcard/ui.xml >/dev/null; adb shell cat /sdcard/ui.xml); then
  key KEYCODE_DPAD_DOWN KEYCODE_DPAD_CENTER
  sleep 4
fi
wait_for "type this code" 20
shot signin

# Enter the TV's code on the "web": sign in as the user and link the code.
CODE=$(grep -oE '"[A-Z0-9]{3} [A-Z0-9]{3}"' "$OUT/$(printf '%02d' $n)-signin.xml" | head -1 | tr -d '" ')
echo "code: $CODE"
TOKEN=$(curl -s -H 'content-type: application/json' -d "{\"username\":\"$USER\",\"password\":\"$PASS\"}" "$SERVER/api/login" | python3 -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -s -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" -d "{\"code\":\"$CODE\"}" "$SERVER/api/devices/link"; echo
wait_for "Continue watching\|Latest in" 30
sleep 4
shot home

# Hero: Play is below the menu, More info to its right.
key KEYCODE_DPAD_DOWN
shot home-hero
key KEYCODE_DPAD_RIGHT KEYCODE_DPAD_CENTER
sleep 4
shot details

key KEYCODE_DPAD_CENTER
sleep 10
shot player
key KEYCODE_DPAD_CENTER
sleep 2
shot player-after-ok
key KEYCODE_DPAD_UP
sleep 1
shot player-controls
key KEYCODE_BACK KEYCODE_BACK
sleep 3
shot back-to-details
key KEYCODE_BACK
sleep 3
shot back-home

# Open the TV Shows library from the menu.
key KEYCODE_DPAD_UP KEYCODE_DPAD_UP KEYCODE_DPAD_UP
for i in 1 2 3 4; do
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  adb shell cat /sdcard/ui.xml | grep -q 'text="TV Shows"[^>]*focused="true"' && break
  key KEYCODE_DPAD_RIGHT
done
shot menu-tv
key KEYCODE_DPAD_CENTER
sleep 4
shot library
key KEYCODE_DPAD_DOWN KEYCODE_DPAD_CENTER
sleep 4
shot series
key KEYCODE_DPAD_DOWN
sleep 1
shot series-episodes
key KEYCODE_DPAD_CENTER
sleep 4
shot episode
key KEYCODE_DPAD_CENTER
sleep 9
shot episode-intro
key KEYCODE_DPAD_CENTER
sleep 3
shot after-skip
# Jump towards the end for Up next.
for i in $(seq 1 7); do adb shell input keyevent KEYCODE_MEDIA_FAST_FORWARD; sleep 0.5; done
sleep 6
shot up-next
key KEYCODE_DPAD_CENTER
sleep 8
shot next-episode
key KEYCODE_BACK KEYCODE_BACK
sleep 3

# Search.
key KEYCODE_BACK KEYCODE_BACK KEYCODE_BACK
sleep 2
shot home-again

adb logcat -d > "$OUT/logcat.txt"
grep -E "FATAL|AndroidRuntime|Silo|ExoPlayer|PlayerActivity" "$OUT/logcat.txt" | grep -v "^--" | tail -80 > "$OUT/logcat-app.txt"
echo "progress on the server:"
curl -s -H "authorization: Bearer $TOKEN" "$SERVER/api/home" | python3 -c 'import sys,json;d=json.load(sys.stdin);print("resume:",[(i["title"],i.get("position")) for i in d["resume"]]);print("nextUp:",[i["title"] for i in d["nextUp"]])' | tee "$OUT/server-state.txt"
