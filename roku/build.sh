#!/bin/sh
# Package the Silo Roku app.
#
#   ./build.sh                       dist/silo-roku.zip (sideload / upload for testing)
#   ./build.sh store                 dist/silo-roku.zip as the Channel Store build (no sign-in with a code)
#   ./build.sh install               sideload the zip onto a Roku in developer mode
#   ./build.sh genkey                make this Roku's signing key (once; keep the printed password and DevID!)
#   ./build.sh package               sideload, then sign it on the Roku: dist/silo-roku-<version>.pkg for the Channel Store
#   ./build.sh rekey old.pkg         put an existing signing key on another (or a factory-reset) Roku
#   ./build.sh screenshot [name]     save what the TV shows to dist/<name>.jpg (for the store listing)
#
# Needs ROKU_IP and ROKU_PASS (the developer web server password). package and rekey also need
# ROKU_SIGN_PASS, the password genkey printed.
set -e
cd "$(dirname "$0")"
version=$(awk -F= '/^major_version/{a=$2}/^minor_version/{b=$2}/^build_version/{c=$2}END{print a"."b"."c}' manifest)

# build [store]: the store build turns on STORE in the manifest, which drops sign-in with a code
# (Roku requires sign-in to happen on the TV).
build() {
  mkdir -p dist
  rm -f dist/silo-roku.zip
  if [ "$1" = "store" ]; then
    stage=$(mktemp -d)
    cp -R manifest source components images fonts "$stage/"
    sed -i.bak 's/STORE=false/STORE=true/' "$stage/manifest" && rm -f "$stage/manifest.bak"
    (cd "$stage" && zip -qr - manifest source components images fonts -x '*.DS_Store') > dist/silo-roku.zip
    rm -rf "$stage"
    echo "Built $(pwd)/dist/silo-roku.zip (version $version, Channel Store build)"
  else
    zip -qr dist/silo-roku.zip manifest source components images fonts -x '*.DS_Store'
    echo "Built $(pwd)/dist/silo-roku.zip (version $version)"
  fi
}

need() {
  : "${ROKU_IP:?Set ROKU_IP to your Roku's IP address (Settings > Network > About)}"
  : "${ROKU_PASS:?Set ROKU_PASS to the developer password you chose when enabling developer mode}"
}

dev() { curl -sS --digest -u "rokudev:$ROKU_PASS" "$@"; }

install() {
  need
  out=$(dev -F "mysubmit=Install" -F "archive=@dist/silo-roku.zip" "http://$ROKU_IP/plugin_install")
  if echo "$out" | grep -qiE "Install Success|Identical to previous version"; then
    echo "Installed on $ROKU_IP. Silo is open on the TV."
  else
    echo "$out" | grep -oiE '"text":"[^"]*"|<font color="red">[^<]*' | head -3
    echo "The Roku didn't accept the upload. Check the IP, the password, and that developer mode is on." >&2
    exit 1
  fi
}

case "$1" in
  ""|zip)
    build ;;
  store)
    build store ;;
  install)
    build; install ;;
  genkey)
    need
    command -v nc >/dev/null || { echo "Needs nc (netcat). Or run: telnet $ROKU_IP 8080, then type genkey" >&2; exit 1; }
    echo "Asking the Roku to make a signing key (takes up to a minute)..."
    out=$( (printf 'genkey\n'; sleep 45) | nc "$ROKU_IP" 8080 2>/dev/null || true)
    echo "$out" | grep -iE "password|dev ?id" || { echo "$out" | tail -5; echo "No key printed. Try: telnet $ROKU_IP 8080, then genkey" >&2; exit 1; }
    echo
    echo "Save the Password and DevID above somewhere safe. Every future update to the store must be signed with this key."
    echo "Then: ROKU_SIGN_PASS=<that password> ./build.sh package" ;;
  package)
    : "${ROKU_SIGN_PASS:?Set ROKU_SIGN_PASS to the password ./build.sh genkey printed}"
    build store; install
    sleep 3
    out=$(dev -F "mysubmit=Package" -F "app_name=Silo/$version" -F "passwd=$ROKU_SIGN_PASS" -F "pkg_time=$(date +%s)000" "http://$ROKU_IP/plugin_package")
    pkg=$(echo "$out" | grep -oE 'pkgs//?[A-Za-z0-9_.-]+\.pkg' | head -1 | sed 's#//*#/#')
    if [ -z "$pkg" ]; then
      echo "$out" | grep -oiE '"text":"[^"]*"|<font color="red">[^<]*' | head -3
      echo "Signing failed. Check ROKU_SIGN_PASS (from genkey) and that this Roku holds the key (./build.sh rekey)." >&2
      exit 1
    fi
    dev -o "dist/silo-roku-$version.pkg" "http://$ROKU_IP/$pkg"
    echo "Signed package: $(pwd)/dist/silo-roku-$version.pkg. Upload it in the Roku Developer Dashboard." ;;
  rekey)
    need
    : "${ROKU_SIGN_PASS:?Set ROKU_SIGN_PASS to the signing password}"
    [ -f "$2" ] || { echo "Usage: ./build.sh rekey path/to/a-package-signed-with-your-key.pkg" >&2; exit 1; }
    out=$(dev -F "mysubmit=Rekey" -F "passwd=$ROKU_SIGN_PASS" -F "archive=@$2" "http://$ROKU_IP/plugin_inspect")
    if echo "$out" | grep -qi "Success"; then echo "This Roku now holds your signing key."; else echo "Rekey failed: wrong password or package." >&2; exit 1; fi ;;
  screenshot)
    need
    name=${2:-screenshot-$(date +%H%M%S)}
    mkdir -p dist
    out=$(dev -F "mysubmit=Screenshot" -F "passwd=" -F "archive=" "http://$ROKU_IP/plugin_inspect")
    img=$(echo "$out" | grep -oE 'pkgs/dev\.(jpg|png)' | head -1)
    [ -n "$img" ] || img="pkgs/dev.jpg"
    dev -o "dist/$name.${img##*.}" "http://$ROKU_IP/$img?time=$(date +%s)"
    echo "Saved dist/$name.${img##*.}" ;;
  *)
    sed -n '2,14p' "$0"; exit 1 ;;
esac
