# Desktop

A Windows-style desktop for Chromebooks. Right-click (two-finger tap) → **Add Object** to put websites, files and folders on it.

## Install it

1. On the Chromebook, open https://yudeedd14-coder.github.io/desktop/
2. Click the **Install** icon at the right end of the address bar.
3. Desktop now appears in the launcher. Right-click it on the shelf → **Pin** to keep it there.

To update it, change the files in this repository. The app picks up the new version from the second time it's opened.

## Chrome extension version

The same files also work as a Chrome extension that opens the desktop by itself at login. That version also needs `manifest.json`, `background.js` and `icons/icon-128.png`, which are kept on the PC rather than here. To use it: go to `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose the folder.
