# Nexus SBG - E — native Android employee app

A real native Android app (Kotlin + Jetpack Compose) that talks straight to the SBG
API. It is **not** a WebView: every screen is native. Package `com.nexusrajan.sbge`.

## Screens
- **Login** — signs in against the SBG API; the session is kept so the app reopens
  signed in.
- **Home** — greeting, "Background GPS active" banner, stat cards (status / hours
  worked / today's visits), Check In/Out, Start Visit, today's tasks and visits.
- **Check In** — punch in/out and breaks, with today's timeline.
- **Visits** — GPS check-in (pick client site + optional work order) and check-out
  with a work-performed note.
- **Tasks** — your open tasks.
- **Profile** — name, roles, server, sign out.
- **Background GPS** — a foreground service records the position every ~60 s and
  posts it to `/my/positions` (works while open or backgrounded; Android may stop it
  if the app is force-closed).

## Which server it uses
`SERVER` in `app/src/main/java/com/nexusrajan/sbge/Api.kt`
(default `https://sbg.nexusrajan.com`). Change it and rebuild to point elsewhere.

## Build the APK
Prerequisites: **JDK 17** and the **Android SDK** (platform 34, build-tools 34), with
`ANDROID_HOME` set or `local.properties` containing `sdk.dir=...`.

```
./gradlew :app:assembleDebug
# -> app/build/outputs/apk/debug/app-debug.apk
```

Debug-signed, fine for sideloading. For a Play Store / signed release, add a keystore
(`signingConfigs`) in `app/build.gradle` and run `./gradlew :app:assembleRelease`.

## Stack
Kotlin 1.9.22 · AGP 8.2.1 · Compose BOM 2024.02.00 · OkHttp 4.12 · minSdk 26 /
target 34. No Google Play Services (location uses the platform `LocationManager`).
