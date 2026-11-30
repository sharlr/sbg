# Nexus SBG - E (Android app)

Capacitor shell that opens the SBG employee app (`https://sbg.nexusrajan.com/e`) as a
native Android app. The web app itself lives in `apps/web`; this project only wraps it.

## Build the APK
Prerequisites: **JDK 17** and the **Android SDK** (platform 34, build-tools 34), with
`ANDROID_HOME` set or `android/local.properties` containing `sdk.dir=...`.

```
npm install
npm run apk        # cap sync android + gradlew assembleDebug
```
Output: `android/app/build/outputs/apk/debug/app-debug.apk`.

Open the native project in Android Studio instead: `npx cap open android`.

## Change the server it points to
Edit `capacitor.config.json` → `server.url`, then `npm run sync` and rebuild.

## Release build (Play Store / signed)
Configure a keystore in `android/app/build.gradle` (signingConfigs), then
`cd android && ./gradlew assembleRelease`.

## App identity
- Name: **Nexus SBG - E**  ·  package: `com.nexusrajan.sbge`
- Change the name in `android/app/src/main/res/values/strings.xml`, the package via
  `capacitor.config.json` + `npx cap sync` (and Android Studio's refactor).
