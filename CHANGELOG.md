## 1.8.0
**Map detection**
- Rewritten to be lighter and more reliable. It now looks for the map title itself instead of waiting for the loading bar, so it works at any HUD scale and when the loading screen is missed.
- Reading the map name uses about 9 times less CPU.
- Map names in Russian, Chinese, Japanese, Korean and Thai are now recognized even when a letter is misread.
- Works on Linux compositors without a classic window manager (niri and similar).
- Windows: if the game window cannot be captured, the app reads the screen instead while the game is focused.
- A browser tab or stream named "Dead by Daylight" is no longer mistaken for the game.
- Settings → Detection shows whether the game was found and the last text read.
- The models for Latin and Cyrillic languages are included, no download needed.

**Overlay and hotkeys**
- Linux: the overlay can be dragged again.
- The overlay stays on the chosen monitor when monitors are reordered, and comes back on screen if its monitor is unplugged.
- A hotkey the system refuses is no longer saved. Arrow keys, Space, Plus and the numeric keypad now work.
- Opening the app a second time brings its window to the front.

**OBS**
- New Browser Source link that shows the map in OBS with a transparent background, thanks to @PlzDntKilMeh. Copy it from Settings → OBS, where you can also change the port, allow other PCs on your network, or turn it off.

**Lobby**
- Rotation changes are shown right away, and a pick is no longer overwritten by an older update.
- Hiding the map only hides it for you.
- Leaving a lobby always works, even if the server does not answer.

**Other**
- The app opens without waiting for the thumbnails.
- Replacing a custom map asks for confirmation.
- Smaller Windows package. The OCR library no longer sends usage data to Microsoft on Linux.

## 1.7.2
- Replaced tesseract.js with PaddleOCR. The endgame "CONTINUE" button and the custom-lobby roster are now read by a much more accurate engine, per-frame OCR is roughly 3x faster, and the blur/threshold image preprocessing is gone.
- UI Restyle

## 1.6.5
- Total rewrite of the map detection system thanks to @Juli0q.
- Added endgame detection to remove the overlay when the game ends.
- Added support for custom games switch

## 1.6.4
- Added system hotkey customize

## 1.6.3
- Added map detection with one-shot mode

## 1.6.2
- Reworked the detection system thanks to @Complexifyed
- Map localization and names updated thanks to @Complexifyed
- Added DbD league maps (partial)

## 1.6.1
- Fixed race condition that caused the auto detector to not turn off sometimes.

## 1.6.0
- Added automatic map detection with tesseract OCR
- Added option to choose the language for OCR
- Added localizations for all maps in all languages
- Fixed overlay not working on some windows versions

## 1.5.4
- Fixed a bug that caused the overlay to not place in the correct position
- Fixed the custom position of the overlay not being saved

## 1.5.3
- Added support for rotation of the overlay displayed image (not synced yet)
- Fix wayland support
- Added option to choose the monitor for the overlay

## 1.5.2
- Code refactoring
- Updated app image (Thanks to Juli0q)
- Updated dependencies to ensure compatibility

## 1.5.1
- Disable FAQ popup option
- Change ctrl-h hotkey to toggle
- Added try functionality to minimize to tray

## 1.4.9
- Downgraded the version of the electron to fix a bug with windows
- Loaded all scripts locally to avoid vulnerability issues

## 1.4.8
- Added support for stream deck

## 1.4.6 - 1.4.7
- Added creator filter on the search bar
- Added custom hotkeys for the maps

## 1.4.5
- Code refactoring

## 1.2.4
- Updated dependencies

## 1.2.3
- Integration of the maps directly from the Github repository
- Api migration
- Maps Contribution page

## 1.2.2
- Fixed a bug with downloading of images that could cause the app to go on an indefinite loop
- Added Changelog

## 1.2.1 
- Fix for Custom Images causing error if image is a PNG
- Added support for linux

## 1.2.0
- Added Obs Window for streamers 
- Added maps from EagerFace 
- Fix for Custom Images causing error 
- Changed Auth System for security 
- Added the option to drag the overlay window position 
- Added FAQ inside the app
