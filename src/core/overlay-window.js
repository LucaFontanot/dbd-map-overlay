const {BrowserWindow, ipcMain, screen, shell} = require('electron');
const {lockDownWebContents} = require('./utils');
const {securePreferences, loadPage} = require('./renderer-pages');

// 'moved' never fires on Linux, so drags are also caught via 'move', debounced
const MOVE_SAVE_DEBOUNCE_MS = 300;

class OverlayWindow {
    window = null;
    settings = null;

    constructor(settings) {
        this.settings = settings || null;
        let classInstance = this;
        ipcMain.on('set-mouse-drag', async (event, drag) => {
            if (!classInstance.window || classInstance.window.isDestroyed()) return
            if (drag === true) {
                classInstance.window.setIgnoreMouseEvents(false);
            } else {
                classInstance.endDrag();
                classInstance.window.setIgnoreMouseEvents(true);
            }
        });
        // Linux only (overlay-preload.js): a focusable:false window is ignored
        // by the window manager there, so -webkit-app-region cannot move it.
        ipcMain.on('overlay-drag', (event, phase) => {
            if (!classInstance.window || classInstance.window.isDestroyed()) return
            if (event.sender !== classInstance.window.webContents) return
            if (phase === 'start') classInstance.startDrag();
            else if (phase === 'move') classInstance.moveDrag();
            else if (phase === 'end') classInstance.endDrag();
        });
    }

    startDrag() {
        if (!this.settings || !this.settings.get('draggable')) return;
        const cursor = screen.getCursorScreenPoint();
        const {x, y, width, height} = this.window.getBounds();
        // getBounds is rounded outward on fractional scaling: feeding that size
        // back would grow the window, so reuse the size last asked for.
        this._drag = {dx: cursor.x - x, dy: cursor.y - y, size: this._size || {width, height}};
    }

    moveDrag() {
        if (!this._drag) return;
        const cursor = screen.getCursorScreenPoint();
        this.window.setBounds({x: cursor.x - this._drag.dx, y: cursor.y - this._drag.dy, ...this._drag.size});
    }

    endDrag() {
        if (!this._drag) return;
        this._drag = null;
        this.savePosition();
    }

    /** Ignore window moves until the next setBounds (display layout changing). */
    holdPosition() {
        this._hold = true;
    }

    savePosition() {
        if (this._moveSaveTimer) {
            clearTimeout(this._moveSaveTimer);
            this._moveSaveTimer = null;
        }
        if (this._hold) return;
        if (!this.settings || !this.settings.get('draggable')) return;
        if (!this.window || this.window.isDestroyed()) return;
        const bounds = this.window.getBounds();
        // Not a drag: main parked the overlay here while its display is gone
        const parked = this._parked;
        if (parked && Math.abs(bounds.x - parked.x) <= 2 && Math.abs(bounds.y - parked.y) <= 2) return;
        this._parked = null;
        if (this.settings.get('overlayX') === bounds.x && this.settings.get('overlayY') === bounds.y) return;
        this.settings.set('overlayX', bounds.x);
        this.settings.set('overlayY', bounds.y);
    }

    show() {
        if (this.window) {
            if (!this.window.isDestroyed()) return
            this.window = null;
        }
        const isDraggable = this.settings && this.settings.get('draggable');
        const savedX = this.settings && this.settings.get('overlayX');
        const savedY = this.settings && this.settings.get('overlayY');
        this.window = new BrowserWindow({
            width: 0,
            height: 0,
            x: (isDraggable && savedX !== null && savedX !== undefined) ? savedX : 0,
            y: (isDraggable && savedY !== null && savedY !== undefined) ? savedY : 0,
            maximizable: true,
            minimizable: false,
            focusable: false,
            skipTaskbar: true,
            alwaysOnTop: true,
            frame: false,
            transparent: true,
            title: "DBD Map Overlay - Overlay",
            webPreferences: securePreferences('overlay-preload.js')
        })
        loadPage(this.window, 'overlay')
        lockDownWebContents(this.window.webContents, shell);
        // On Windows, 'screen-saver' level is not supported and gets silently ignored.
        // Use 'pop-up-menu' on Windows which correctly maps to HWND_TOPMOST and stays
        // above fullscreen game windows. On other platforms keep 'screen-saver'.
        const alwaysOnTopLevel = process.platform === 'win32' ? 'pop-up-menu' : 'screen-saver';
        this.window.setAlwaysOnTop(true, alwaysOnTopLevel);
        this.window.setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: true});
        this.window.setSkipTaskbar(true);
        this.window.setIgnoreMouseEvents(true, { forward: true });

        // On Windows, periodically re-assert always-on-top to prevent the game
        // or other HWND_TOPMOST windows from pushing the overlay behind them.
        if (process.platform === 'win32') {
            this._alwaysOnTopInterval = setInterval(() => {
                if (this.window && !this.window.isDestroyed()) {
                    this.window.setAlwaysOnTop(true, 'pop-up-menu');
                }
            }, 1000);
        }

        const savePosition = () => this.savePosition();
        this.window.on('moved', savePosition);
        this.window.on('move', () => {
            if (!this.settings || !this.settings.get('draggable')) return;
            if (this._moveSaveTimer) clearTimeout(this._moveSaveTimer);
            this._moveSaveTimer = setTimeout(savePosition, MOVE_SAVE_DEBOUNCE_MS);
        });
    }

    send(event, ...data) {
        if (this.window && !this.window.isDestroyed()) {
            this.window.webContents.send(event, ...data);
        }
    }

    setSize(width, height) {
        if (this.window) {
            this.window.setSize(width, height);
        }
    }

    /** @param {{temporary?: boolean}} opts temporary: do not save this position as the user's */
    setBounds(bounds, {temporary = false} = {}) {
        this._hold = false;
        if (this.window) {
            this._size = {width: bounds.width, height: bounds.height};
            // A map change mid-drag resizes the overlay without pulling it off the cursor
            if (this._drag) {
                this._drag.size = this._size;
                this.moveDrag();
                return;
            }
            this._parked = temporary ? {x: bounds.x, y: bounds.y} : null;
            this.window.setBounds(bounds);
        }
    }

    setPosition(x, y) {
        if (this.window) {
            this.window.setPosition(x, y);
        }
    }

    getBounds() {
        if (this.window) {
            return this.window.getBounds();
        }
        return {width: 0, height: 0};
    }

    close() {
        this._drag = null;
        if (this._moveSaveTimer) {
            clearTimeout(this._moveSaveTimer);
            this._moveSaveTimer = null;
        }
        if (this._alwaysOnTopInterval) {
            clearInterval(this._alwaysOnTopInterval);
            this._alwaysOnTopInterval = null;
        }
        if (this.window) {
            if (!this.window.isDestroyed()) this.window.close();
            this.window = null;
        }
    }
}

module.exports = OverlayWindow;