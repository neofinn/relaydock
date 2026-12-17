# RelayDock phone apps (Android + iOS)

A native app (Capacitor 9) that opens on its own start screen:

- **Sign up** sets up a whole RelayDock server on the user's own VPS from the phone. The user enters an email and password for
  their account, the VPS's IP address and its SSH login (password or private key), and optionally a domain (empty = a free
  `<ip>.sslip.io` address). The app connects over SSH (its own client, `android/.../ssh/`), copies the installer it carries
  (`deploy/hostinger/bootstrap.sh`) to the VPS and runs it in a live terminal (xterm.js) where the user can also type commands,
  e.g. a sudo password. The installer keeps running if the connection drops (Try again follows it). When the site answers over
  HTTPS, the app opens it and the server's sign-in page creates the owner account.
- **Sign in** opens a server that's already set up and signs in. Every server has its own accounts, so the user enters their
  server's address (or pastes an invite link, which creates their account there) with their email and password. Nothing is
  filled in for a new install: the field only remembers this phone's last server, so nobody lands on someone else's server.

After that the app opens the server directly, so new features show up without an app update. **Settings → Switch server**
(and *Use a different server* on the sign-in page) goes back to the start screen. The VPS login is used only during setup and is
never stored; the app remembers each server's SSH host key and refuses a changed one unless the user confirms. The account email
and password travel to the server's sign-in page in the URL fragment (`#rd=…`, never sent over the network) and the page removes
it at once.

Setting up a server from the phone works in the Android app; the iOS app offers Sign in and shows the install command instead.

## Get the apps without a computer
GitHub → Actions → **Phone apps** → *Run workflow* (you can type another server address). When it finishes, download:
- `relaydock-android` → `app-debug.apk`. Open it on an Android phone to install (allow "install unknown apps" once).
- `relaydock-ios-simulator` (iOS is postponed: only when you tick *Also build the iOS app*) → proof that the iOS app compiles. Installing on an iPhone needs an Apple Developer account (below).

## Build locally
Needs Node 24. Android also needs JDK 21 and the Android SDK; iOS needs a Mac with Xcode.

```bash
cd mobile && npm ci            # also puts the terminal, the installer and config into www/vendor (scripts/prepare-www.mjs)
RELAYDOCK_URL=https://mydev.kokalscm.tech npm run sync
npm run android:debug          # → android/app/build/outputs/apk/debug/app-debug.apk
npm run ios:open               # opens Xcode: pick your team, then Run on your iPhone
```

## Store releases
- **Google Play**: create a keystore (`keytool -genkeypair -v -keystore release.jks -alias relaydock -keyalg RSA -keysize 2048 -validity 10000`)
  and add GitHub secrets `ANDROID_KEYSTORE_BASE64` (`base64 -w0 release.jks`), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`,
  `ANDROID_KEY_PASSWORD`. The workflow then also produces a signed `.apk` and the `.aab` for the Play Console. Never commit the keystore.
- **App Store / TestFlight**: needs an Apple Developer account ($99/year). Open `ios/App/App.xcodeproj` in Xcode, set your team,
  and use Product → Archive, or add signing to the workflow with fastlane.

## Change the icon, name or server
- Icon/splash: replace the files in `assets/`, then `npx capacitor-assets generate --android --ios`.
- Name and app id: `capacitor.config.ts` (`RELAYDOCK_APP_ID`), then `npx cap sync`.
- Where the iOS app's install command downloads the installer: `RELAYDOCK_URL=https://… npm run sync`, or the *server_url* input of the workflow.
- Name on the start screen: `RELAYDOCK_APP_NAME`.
