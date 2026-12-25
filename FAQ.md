# List of common questions about this app

## Can you get banned for using this app?
No, as stated in the DBD EULA, you can't use any software that interacts, modify or read any aspect of the game, this app doesn't do any of that.  
The app runs on a separate window. If you turn on Auto-detect it takes screenshots of the game window, like a recording program does, and reads the map name from the picture. It never touches the game's memory or files.  
It is like saying that you can get banned for using Discord while playing DBD.

## Why I can't see the overlay if in FullScreen?
Because, when on FullScreen, the game takes control of the screen and doesn't allow any other app to be on top of it.  
Other apps like Steam and Discord are whitelisted by the game, so they can be on top of the game.
Reminding what is said in the previous question, this app doesn't interact with the game.  
### How to fix
Go to the game graphic settings and set it to "Windowed" or "Windowed Fullscreen"  
By doing this, the game will not take control of the screen and the overlay will be visible.

## The app doesn't work after using a custom image
As stated in this app ToS, the app uses CloudFlare CSAM detection to block any uses of illegal images. This will block the user from using the app.
There will be a manual check of the image, if found to be illegal, the user will be permanently blocked, otherwise you will be unblocked.

## How does auto-detection work?
1. In **Settings → Detection** choose the language your game is set to.
2. Turn on the **Auto-detect** switch in the top bar of the app.
3. When a match starts, the game prints the map name in the bottom-left corner. The app reads it and shows the map.

There are two detection modes in **Settings → Detection**:
- **Automatic** (default): the app watches the game window by itself, no key needed.
- **Keybind**: nothing runs in the background. Press the detect key (**F8** by default, you can change it in **Settings → Hotkeys**) when the map name appears. The Auto-detect switch must be on in this mode too.

The map stays on screen until the next one is detected. If you want it to disappear at the end of the match, turn on end-of-match detection in **Settings → Detection**.

If it shows another artist's layout, pick your preferred creator in **Settings → Detection**.

## Auto-detection does not find my map
Open **Settings → Detection** while the game is running and look at the status lines:
- **Game window not found**: start the game, and restart the app if it still does not appear.
- **The game is minimized** or **The game picture is blank**: set the game to "Borderless" or "Windowed".
- **Last text read from the game** shows the wrong text: check that the language is the one of the game.

If it still fails, open an issue on GitHub and attach the file from **Settings → General → Debug log**.

## Where is the source code of the Server?
Currently, the source code of the server is not public, but it will be in the future.

