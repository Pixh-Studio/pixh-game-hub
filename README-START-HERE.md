# PIXH Games Hub: beginner guide

You only edit 3 places: your game folders, `web-library/games.json`, and your username/URL (search for YOUR_USERNAME and YOUR_PROJECT).

## 1. Put your games in
Copy each game's files into its folder under `web-library/games/` (`aura-farm`, `the-gen-z-penguin`). Each folder must have `index.html` directly inside. Delete the PUT-GAME-HERE.txt files. Optional: add a cover image (e.g. `games/aura-farm/cover.png`) and add `"cover": "games/aura-farm/cover.png"` to that game in games.json.

## 2. Create the GitHub repository
1. On github.com: **+** > **New repository**, name `pixh-game-hub`, **Public**, Create.
2. Click **Add file > Upload files**, drag in everything from this package (including the `.github` folder; if it won't upload, use **Add file > Create new file**, type `.github/workflows/build-apk.yml` as the name, and paste that file's text). Commit.
3. Replace YOUR_USERNAME with your GitHub name in `web-library/games.json` and `web-library/download/index.html` (pencil icon to edit).

## 3. Put the games online (free)
Cloudflare dashboard > Workers & Pages > Create > Pages > Connect to Git > pick `pixh-game-hub`. Framework: None. Build command: empty. Output directory: `web-library`. Save and Deploy. You get a link like `https://pixh-game-hub.pages.dev`. **Never change this address later**, or players lose their saved progress.
Then edit `android-hub/www/js/app.js` and replace `https://YOUR_PROJECT.pages.dev` with your link.

## 4. Build the APK
Optional icon: add a 1024x1024 `icon.png` into `android-hub/assets/`.
GitHub > **Actions** > Build Android APK > **Run workflow**. Wait ~4 minutes for the green check.

## 5. Install
On your phone open `https://YOUR_LINK.pages.dev/download/`, tap Download APK, then Install.

## Adding a game later
Add its folder to `web-library/games/`, add one entry in `games.json` (copy an existing one), commit. No new APK needed. To launch the "coming soon" game: set its `path`, change `"status"` to `"live"`.

## Updating the app itself
After each new APK build, set `"latestBuild"` in games.json to that build number (shown in the Release name). Older installs then show an "update available" banner.

## Important: permanent signing key
Without a key, each build is signed differently and Android won't update over an older install. Ask me and I'll walk you through creating one in 5 minutes. Then add 3 GitHub secrets (Settings > Secrets > Actions): `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`. The builder uses them automatically.
