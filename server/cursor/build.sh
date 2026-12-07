#!/bin/bash
# Builds cursor/phone-pilot-cursor.jar (a dex that app_process runs on the phone) from src/.
# Needs a JDK 11 or newer in JAVA_HOME, and the Android SDK in ANDROID_SDK_ROOT (or ANDROID_HOME) with
# platforms/$ANDROID_PLATFORM/android.jar and build-tools/$BUILD_TOOLS/lib/d8.jar. Runs in Git Bash or any bash.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"

fail() {
  echo "build.sh: $*" >&2
  exit 1
}

JDK="${JAVA_HOME:-}"
SDK="${ANDROID_SDK_ROOT:-${ANDROID_HOME:-}}"
[ -n "$JDK" ] || fail "defina JAVA_HOME com a pasta de um JDK 11 ou mais novo."
[ -n "$SDK" ] || fail "defina ANDROID_SDK_ROOT (ou ANDROID_HOME) com a pasta do Android SDK."
JDK="${JDK//\\//}"
SDK="${SDK//\\//}"
PLATFORM="${ANDROID_PLATFORM:-android-36}"
TOOLS="${BUILD_TOOLS:-35.0.0}"
ANDROID_JAR="$SDK/platforms/$PLATFORM/android.jar"
D8="$SDK/build-tools/$TOOLS/lib/d8.jar"

JAVAC="$JDK/bin/javac"
JAVA="$JDK/bin/java"
[ -f "$JAVAC" ] || [ -f "$JAVAC.exe" ] || fail "não achei o javac em $JDK/bin. JAVA_HOME precisa ser a pasta de um JDK, não de um JRE."
[ -f "$ANDROID_JAR" ] || fail "não achei $ANDROID_JAR. Instale \"platforms;$PLATFORM\" com o sdkmanager, ou defina ANDROID_PLATFORM com a que você tem."
[ -f "$D8" ] || fail "não achei $D8. Instale \"build-tools;$TOOLS\" com o sdkmanager, ou defina BUILD_TOOLS com a versão que você tem."

OUT="$HERE/build"
rm -rf "$OUT"
mkdir -p "$OUT/classes"
"$JAVAC" --release 11 -Xlint:-options -encoding UTF-8 -cp "$ANDROID_JAR" -d "$OUT/classes" "$HERE"/src/phonepilot/*.java
find "$OUT/classes" -name '*.class' > "$OUT/classes.txt"
"$JAVA" -cp "$D8" com.android.tools.r8.D8 --release --min-api 30 --lib "$ANDROID_JAR" --output "$OUT/phone-pilot-cursor.jar" $(cat "$OUT/classes.txt")
mv "$OUT/phone-pilot-cursor.jar" "$HERE/phone-pilot-cursor.jar"
rm -rf "$OUT"
ls -la "$HERE/phone-pilot-cursor.jar"
