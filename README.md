# Stitch Count

A knitting row and stitch counter that you add to your iPhone's Home Screen. It doesn't use the App Store.

## Getting it onto your iPhone

The iPhone has to load the app once from an `https://` address. After that it works offline. GitHub Pages hosts it for free:

1. Make a free account at github.com and create a **public** repository, e.g. `stitch-count`.
2. Choose **Add file → Upload files** and drag in everything inside this `knit-counter` folder, including the `icons` and `vendor` folders. Then commit.
3. Go to **Settings → Pages**, set Source to **Deploy from a branch** with branch **main** and folder **/ (root)**, then save.
4. After a minute your app is at `https://<your-username>.github.io/stitch-count/`.
5. Open that address in **Safari** on your iPhone and tap **Share → Add to Home Screen**.

## Updating the app later

Upload the changed files to the repository. Also change `VERSION` in `sw.js` (e.g. `v1` → `v2`) so phones pick up the new version.

Your projects are stored on the phone itself, not on GitHub. Use **⋯ → Save a backup file** from time to time.

## Testing on a computer

Run `node ../serve.js` and open http://127.0.0.1:8765.
