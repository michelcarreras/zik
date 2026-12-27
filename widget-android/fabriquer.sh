#!/bin/sh
# Fabrique zik-visu.apk sans Gradle. Demande un JDK, les « build-tools » et la « platform » Android.
# Usage : BUILD_TOOLS=... ANDROID_JAR=.../android.jar CLE=cle.jks MDP=... ./fabriquer.sh sortie.apk
set -eu
ici=$(cd "$(dirname "$0")" && pwd)
sortie=${1:-zik-visu.apk}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

mkdir -p "$tmp/assets" "$tmp/gen" "$tmp/classes" "$tmp/dex"
cp "$ici"/assets/* "$tmp/assets/"
# moteur, visuels et effets sont ceux du site
cp "$ici/../app/vendor/butterchurn/butterchurn.js" "$ici/../app/vendor/butterchurn/visuels.js" "$ici/../app/js/visu-effets.js" "$tmp/assets/"
cp "$ici/../app/vendor/butterchurn/LICENSE.txt" "$tmp/assets/LICENSE-butterchurn.txt"

"$BUILD_TOOLS/aapt2" compile --dir "$ici/res" -o "$tmp/res.zip"
"$BUILD_TOOLS/aapt2" link -I "$ANDROID_JAR" --manifest "$ici/AndroidManifest.xml" -A "$tmp/assets" --java "$tmp/gen" -o "$tmp/base.apk" "$tmp/res.zip"
javac -Xlint:-options -source 8 -target 8 -encoding UTF-8 -classpath "$ANDROID_JAR" -d "$tmp/classes" "$ici"/src/com/tarkalys/zikvisu/*.java "$tmp"/gen/com/tarkalys/zikvisu/R.java
"$BUILD_TOOLS/d8" --release --min-api 26 --lib "$ANDROID_JAR" --output "$tmp/dex" $(find "$tmp/classes" -name '*.class')
(cd "$tmp/dex" && zip -q "$tmp/base.apk" classes.dex)
"$BUILD_TOOLS/zipalign" -f -p 4 "$tmp/base.apk" "$tmp/aligne.apk"
"$BUILD_TOOLS/apksigner" sign --ks "$CLE" --ks-pass "pass:$MDP" --out "$sortie" "$tmp/aligne.apk"
rm -f "$sortie.idsig"
