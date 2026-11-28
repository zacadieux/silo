#!/bin/sh
# Package the Silo Roku app for sideloading, and optionally install it on a Roku in developer mode.
#
#   ./build.sh                                  -> dist/silo-roku.zip
#   ROKU_IP=192.168.1.50 ROKU_PASS=xxxx ./build.sh install
#
set -e
cd "$(dirname "$0")"
mkdir -p dist
rm -f dist/silo-roku.zip
zip -qr dist/silo-roku.zip manifest source components images -x '*.DS_Store'
echo "Built $(pwd)/dist/silo-roku.zip"

if [ "$1" = "install" ]; then
  : "${ROKU_IP:?Set ROKU_IP to your Roku's IP address (Settings > Network > About)}"
  : "${ROKU_PASS:?Set ROKU_PASS to the developer password you chose when enabling developer mode}"
  out=$(curl -sS --digest -u "rokudev:$ROKU_PASS" -F "mysubmit=Install" -F "archive=@dist/silo-roku.zip" "http://$ROKU_IP/plugin_install")
  if echo "$out" | grep -qiE "Install Success|Identical to previous version"; then
    echo "Installed on $ROKU_IP. Silo is open on the TV."
  else
    echo "$out" | sed -n 's/.*<font color="red">\(.*\)<\/font>.*/\1/p'
    echo "The Roku didn't accept the upload. Check the IP, the password, and that developer mode is on." >&2
    exit 1
  fi
fi
