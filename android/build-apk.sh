#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

VERSION_CODE="${VERSION_CODE:-2}"
VERSION_NAME="${VERSION_NAME:-1.1.0}"

VITE_OFFLINE_ONLY=true bun run build
mkdir -p android/app/src/main/assets/www updates
rm -rf android/app/src/main/assets/www/*
cp -r dist/* android/app/src/main/assets/www/
rm -rf android/app/src/main/assets/www/assets/aistudio

cat > android/app/src/main/assets/www/version.json <<EOF
{"versionCode":${VERSION_CODE},"versionName":"${VERSION_NAME}"}
EOF

# Package OTA web bundle zip so installed APKs fast-forward updates without re-downloading the APK
python3 -c "
import os, zipfile
base = 'android/app/src/main/assets/www'
with zipfile.ZipFile('updates/www.zip', 'w', compression=zipfile.ZIP_DEFLATED) as zf:
    for root, _, files in os.walk(base):
        for f in files:
            full = os.path.join(root, f)
            arc = os.path.relpath(full, base)
            zf.write(full, arc)
"
cat > updates/latest.json <<EOF
{
  "versionCode": ${VERSION_CODE},
  "versionName": "${VERSION_NAME}",
  "bundleUrl": "https://raw.githubusercontent.com/aryanspaceconnect/reads/main/updates/www.zip"
}
EOF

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
  --version-code "$VERSION_CODE" \
  --version-name "$VERSION_NAME" \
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
rm -rf "$OUT"
"$BT/apksigner" verify reads.apk
ls -lh reads.apk updates/www.zip updates/latest.json
