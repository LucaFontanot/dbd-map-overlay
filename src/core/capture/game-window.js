'use strict';

/**
 * GameCapture — finds the Dead by Daylight window and grabs its pixels.
 *
 * Three ways in, picked by what works on the machine:
 *   window   node-screenshots window grab (default)
 *   x11      our own X11 client, where node-screenshots cannot list windows
 *            (Wayland compositors whose XWayland has no EWMH window manager)
 *   monitor  the monitor the game is on, when the window grab stays blank
 *            (exclusive fullscreen); only while the game is the focused window
 *
 * No Electron in here, and the native module is injected, so it runs in tests.
 */

const { isBlankFrame } = require('../ocr/frame');
const { X11Client } = require('./x11-client');

const STEAM_APP_CLASS = 'steam_app_381210';
/** A match on the title is re-checked this often: the real game may have started since. */
const WEAK_MATCH_TTL_MS = 10000;
/** Blank window grabs in a row before the monitor is tried. */
const BLANK_LIMIT = 3;
/** While reading the monitor, the window grab is tried again this often. */
const WINDOW_RETRY_MS = 10000;
/** Launcher splash and helper windows carry the game's name too. */
const MIN_WIDTH = 640;
const MIN_HEIGHT = 360;

const squash = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * How sure we are that a window is the game: 3 = the game's own process, 2 = its
 * exact title (the Steam install folder has it too), 1 = something that merely
 * mentions it (a stream, a wiki tab, GeForce NOW), 0 = unrelated.
 */
function gameWindowScore({ title, appName }) {
    const name = squash(title);
    const app = squash(appName);
    if (app === squash(STEAM_APP_CLASS) || app.startsWith('deadbydaylight')) return 3;
    if (name === 'deadbydaylight') return 2;
    if (name.includes('deadbydaylight')) return 1;
    return 0;
}

/** Best candidate first by score, then by area (the splash is smaller than the game). */
function pickGameWindow(windows) {
    let best = null;
    for (const window of windows) {
        const score = gameWindowScore(window);
        if (!score || window.width < MIN_WIDTH || window.height < MIN_HEIGHT) continue;
        const area = window.width * window.height;
        if (!best || score > best.score || (score === best.score && area > best.area)) best = { window, score, area };
    }
    return best;
}

/** Reads a node-screenshots getter, which throws once the window is gone. */
const read = (window, getter, fallback) => {
    try { return window[getter](); } catch { return fallback; }
};

class GameCapture {
    /**
     * @param {object} [options]
     * @param {() => {Window: object, Monitor: object}} [options.native] node-screenshots
     * @param {() => Promise<X11Client>} [options.connectX11]
     * @param {string} [options.platform]
     * @param {() => number} [options.now]
     */
    constructor({ native, connectX11, platform, now } = {}) {
        this._native = native || (() => require('node-screenshots'));
        this._connectX11 = connectX11 || (() => X11Client.connect());
        this._platform = platform || process.platform;
        this._now = now || Date.now;
        this.reset();
    }

    reset() {
        this._epoch = (this._epoch || 0) + 1;
        this._target = null;
        this._blanks = 0;
        this._useMonitor = false;
        if (this._x11) this._x11.close();
        this._x11 = null;
        /** Set once node-screenshots failed to list windows and X11 took over. */
        this._x11Only = false;
        this._last = { state: 'unknown' };
    }

    /**
     * Outcome of the last grab, for the log and the Settings health panel.
     * @returns {{state: 'unknown'|'missing'|'minimized'|'blank'|'error'|'ok', title?: string, width?: number, height?: number, via?: string, message?: string}}
     */
    get status() { return this._last; }

    /** @returns {Promise<{data: Buffer, width: number, height: number, channels: number}|null>} */
    async grab() {
        const cached = this._target;
        const frame = await this._grabOnce();
        // The game was restarted since the last grab: look it up again right away,
        // keybind mode has no next tick.
        if (!frame && cached && this._last.state === 'error') return this._grabOnce();
        return frame;
    }

    async _grabOnce() {
        try {
            const target = await this._find();
            if (!target) {
                this._last = { state: 'missing' };
                return null;
            }
            if (target.window && read(target.window, 'isMinimized', false)) {
                this._last = { state: 'minimized', title: target.title };
                return null;
            }
            if (this._useMonitor && this._now() >= this._windowRetryAt) {
                this._useMonitor = false;
                this._blanks = BLANK_LIMIT - 1; // still blank: straight back to the monitor
            }
            const via = target.id ? 'x11' : (this._useMonitor ? 'monitor' : 'window');
            const frame = await this._pixels(target, via);
            if (!frame) return null;
            if (isBlankFrame(frame)) return this._onBlank(target, frame, via);
            this._blanks = 0;
            this._last = { state: 'ok', title: target.title, width: frame.width, height: frame.height, via };
            return frame;
        } catch (err) {
            this._target = null; // closed or recreated since the last tick: look it up again
            this._last = { state: 'error', message: err.message };
            return null;
        }
    }

    async _pixels(target, via) {
        if (via === 'x11') return this._x11.capture(target.id);
        let source = target.window;
        if (via === 'monitor') {
            // The monitor shows whatever is on top, so read it only for the focused game.
            if (!read(target.window, 'isFocused', false)) {
                this._last = { state: 'blank', title: target.title, via };
                return null;
            }
            source = target.window.currentMonitor();
        }
        const image = await source.captureImage();
        // Only a game that fills the monitor: every region we read is a fraction of the game picture.
        if (via === 'monitor' && Math.abs(image.width - read(target.window, 'width', 0)) > image.width * 0.02) {
            this._useMonitor = false;
            this._blanks = 0;
            this._last = { state: 'blank', title: target.title, via };
            return null;
        }
        const data = await image.toRaw();
        return { data, width: image.width, height: image.height, channels: 4 };
    }

    /**
     * A blank frame is normal for a moment (fades, loading), so it is still handed
     * to the caller; several in a row switch between window and monitor grabs.
     */
    _onBlank(target, frame, via) {
        this._blanks++;
        if (this._blanks >= BLANK_LIMIT && !target.id && this._platform === 'win32') {
            this._useMonitor = !this._useMonitor;
            this._windowRetryAt = this._now() + WINDOW_RETRY_MS;
            this._blanks = 0;
        }
        this._last = { state: 'blank', title: target.title, width: frame.width, height: frame.height, via };
        return frame;
    }

    async _find() {
        const cached = this._target;
        if (cached && (cached.score === 3 || this._now() - cached.foundAt < WEAK_MATCH_TTL_MS)) {
            if (cached.id) return cached;
            const title = read(cached.window, 'title', null);
            if (title !== null && gameWindowScore({ title, appName: cached.appName }) === cached.score) return cached;
        }
        this._target = null;
        const best = pickGameWindow(await this._list());
        if (!best) {
            this._useMonitor = false;
            return null;
        }
        this._target = { ...best.window, score: best.score, foundAt: this._now() };
        return this._target;
    }

    async _list() {
        if (!this._x11Only) {
            try {
                return this._native().Window.all().map(window => ({
                    window,
                    title: read(window, 'title', ''),
                    appName: read(window, 'appName', ''),
                    width: read(window, 'width', 0),
                    height: read(window, 'height', 0),
                }));
            } catch (err) {
                if (this._platform !== 'linux') throw err;
                console.warn(`GameCapture: window list unavailable (${err.message}), using the X11 client`);
                this._x11Only = true;
            }
        }
        if (!this._x11 || this._x11.closed) {
            const epoch = this._epoch;
            const client = await this._connectX11();
            if (epoch !== this._epoch) {
                client.close();
                throw new Error('capture was reset');
            }
            this._x11 = client;
        }
        return this._x11.windows();
    }
}

module.exports = { GameCapture, gameWindowScore, pickGameWindow };
