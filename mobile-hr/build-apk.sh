#!/usr/bin/env bash
# Build the SBG - RH debug APK. Regenerates the native android/ project, applies the
# Gradle network-resilience config (so a single flaky download doesn't disable Maven Central),
# then assembles the debug APK. Run from mobile-hr/.
set -e
export JAVA_HOME="${JAVA_HOME:-/c/Program Files/Microsoft/jdk-17.0.21.103-hotspot}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/android-sdk}"
npx --yes expo prebuild --platform android --no-install
cat >> android/gradle.properties <<'PROPS'

# Network resilience for flaky connections to Maven Central
systemProp.org.gradle.internal.http.connectionTimeout=180000
systemProp.org.gradle.internal.http.socketTimeout=180000
org.gradle.internal.repository.max.retries=10
org.gradle.internal.repository.initial.backoff=1000
PROPS
( cd android && ./gradlew.bat :app:assembleDebug --no-daemon --console=plain )
echo "APK: android/app/build/outputs/apk/debug/app-debug.apk"
