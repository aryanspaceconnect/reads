#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VITE_OFFLINE_ONLY=true bun run build
mkdir -p android/app/src/main/assets/www
rm -rf android/app/src/main/assets/www/*
cp -r dist/* android/app/src/main/assets/www/
rm -rf android/app/src/main/assets/www/assets/aistudio

SDK="${ANDROID_HOME:-/opt/android-sdk}"
BT="$SDK/build-tools/35.0.0"
ANDROID_JAR="$SDK/platforms/android-35/android.jar"
APP=android/app/src/main
OUT=android/build
rm -rf "$OUT"
mkdir -p "$OUT/compiled_res" "$OUT/gen" "$OUT/classes" "$OUT/dex" "$OUT/apk"

"$BT/aapt2" compile --dir "$APP/res" -o "$OUT/compiled_res.zip"
"$BT/aapt2" link \
  -o "$OUT/apk/unsigned.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$APP/AndroidManifest.xml" \
  --min-sdk-version 24 \
  --target-sdk-version 34 \
  --version-code 1 \
  --version-name "1.0.0" \
  --java "$OUT/gen" \
  -A "$APP/assets" \
  "$OUT/compiled_res.zip" \
  --auto-add-overlay

javac --release 8 -cp "$ANDROID_JAR" -d "$OUT/classes" \
  "$OUT/gen/app/reads/reader/R.java" \
  "$APP/java/app/reads/reader/MainActivity.java"

"$BT/d8" --release --min-api 24 --lib "$ANDROID_JAR" --output "$OUT/dex" \
  $(find "$OUT/classes" -name '*.class')

python3 -c "
import zipfile
with zipfile.ZipFile('$OUT/apk/unsigned.apk', 'a', compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write('$OUT/dex/classes.dex', 'classes.dex')
"
"$BT/zipalign" -f -p 4 "$OUT/apk/unsigned.apk" "$OUT/apk/aligned.apk"

KEYSTORE="$HOME/.android/debug.keystore"
if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$HOME/.android"
  keytool -genkey -v -keystore "$KEYSTORE" -storepass android -alias androiddebugkey \
    -keypass android -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Android Debug,O=Android,C=US" >/dev/null 2>&1
fi

"$BT/apksigner" sign \
  --ks "$KEYSTORE" \
  --ks-pass pass:android \
  --key-pass pass:android \
  --ks-key-alias androiddebugkey \
  --out reads.apk \
  "$OUT/apk/aligned.apk"

rm -f reads.apk.idsig
"$BT/apksigner" verify reads.apk
ls -lh reads.apk
