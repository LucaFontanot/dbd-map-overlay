const {test} = require('node:test');
const assert = require('node:assert');
const {EventEmitter} = require('events');

const ipcMain = new EventEmitter();
ipcMain.handle = () => {};
const screen = new EventEmitter();
let displays = [];
let cursor = {x: 0, y: 0};
screen.getAllDisplays = () => displays;
screen.getPrimaryDisplay = () => displays[0];
screen.getCursorScreenPoint = () => cursor;

const stub = (name, exports) => {
    const id = require.resolve(name);
    require.cache[id] = {id, filename: id, loaded: true, exports};
};
stub('electron', {ipcMain, screen, shell: {}, app: {whenReady: () => Promise.resolve()}, BrowserWindow: class {}});
stub('electron-updater', {autoUpdater: new EventEmitter()});

const OverlayWindow = require('../src/core/overlay-window');
const MainWindow = require('../src/core/main-window');

// Past the display-change debounce in main-window.js
const settle = () => new Promise(resolve => setTimeout(resolve, 600));

const display = (id, x, width = 1920, height = 1080) => {
    const bounds = {x, y: 0, width, height};
    return {id, bounds, workArea: bounds, scaleFactor: 1};
};

function fakeSettings(values) {
    const settings = new EventEmitter();
    settings.values = {monitor: 0, monitorId: null, ...values};
    settings.get = (key) => settings.values[key];
    settings.set = (key, value) => {
        settings.values[key] = value;
        settings.emit('change', key, value);
    };
    settings.forRenderer = () => settings.values;
    return settings;
}

function overlayWith(settings) {
    ipcMain.removeAllListeners();
    const overlay = new OverlayWindow(settings);
    overlay.window = {
        bounds: {x: 0, y: 0, width: 0, height: 0},
        webContents: {},
        isDestroyed: () => false,
        setIgnoreMouseEvents: () => {},
        setBounds(bounds) { this.bounds = bounds; },
        // Like fractional scaling: always reported a pixel larger than asked
        getBounds() { return {...this.bounds, width: this.bounds.width + 1, height: this.bounds.height + 1}; },
    };
    return overlay;
}

test('drag follows the cursor, keeps the size and saves on release', () => {
    const settings = fakeSettings({draggable: true, overlayX: 100, overlayY: 100});
    const overlay = overlayWith(settings);
    const drag = (phase, sender = overlay.window.webContents) => ipcMain.emit('overlay-drag', {sender}, phase);
    overlay.setBounds({x: 100, y: 100, width: 250, height: 200});

    cursor = {x: 130, y: 150};
    drag('start', {});
    cursor = {x: 500, y: 500};
    drag('move');
    assert.strictEqual(overlay.window.bounds.x, 100, 'start from another page is ignored');

    cursor = {x: 130, y: 150};
    drag('start');
    for (cursor of [{x: 200, y: 160}, {x: 2130, y: 450}]) drag('move');
    assert.deepStrictEqual(overlay.window.bounds, {x: 2100, y: 400, width: 250, height: 200});

    // Another map arrives mid-drag
    overlay.setBounds({x: 100, y: 100, width: 300, height: 300});
    assert.deepStrictEqual(overlay.window.bounds, {x: 2100, y: 400, width: 300, height: 300});

    drag('end');
    assert.deepStrictEqual([settings.get('overlayX'), settings.get('overlayY')], [2100, 400]);
    cursor = {x: 0, y: 0};
    drag('move');
    assert.strictEqual(overlay.window.bounds.x, 2100);
});

test('no drag when the overlay is not draggable, and disabling it ends one', () => {
    const settings = fakeSettings({draggable: false});
    const overlay = overlayWith(settings);
    const event = {sender: overlay.window.webContents};
    ipcMain.emit('overlay-drag', event, 'start');
    assert.ok(!overlay._drag);
    settings.values.draggable = true;
    ipcMain.emit('overlay-drag', event, 'start');
    assert.ok(overlay._drag);
    ipcMain.emit('set-mouse-drag', {}, false);
    assert.ok(!overlay._drag);
});

test('a dragged overlay is parked while its display is gone and returns with it', async () => {
    screen.removeAllListeners();
    displays = [display(1, 0), display(2, 1920)];
    const settings = fakeSettings({draggable: true, overlayX: 3000, overlayY: 100});
    const overlay = overlayWith(settings);
    const main = new MainWindow({}, overlay, settings);
    await Promise.resolve();
    main.placeOverlay({width: 250, height: 200});
    assert.strictEqual(overlay.window.bounds.x, 3000);

    displays = [display(1, 0)];
    screen.emit('display-removed');
    screen.emit('display-metrics-changed');
    await settle();
    assert.strictEqual(overlay.window.bounds.x, 1920 - 250);
    overlay.savePosition(); // the window's own 'move' event
    assert.strictEqual(settings.get('overlayX'), 3000);

    displays = [display(1, 0), display(2, 1920)];
    screen.emit('display-added');
    await settle();
    assert.strictEqual(overlay.window.bounds.x, 3000);
});

test('the chosen monitor survives a reorder and the renderer index follows', async () => {
    screen.removeAllListeners();
    displays = [display(1, 0), display(2, 1920)];
    const settings = fakeSettings({position: 1});
    const overlay = overlayWith(settings);
    const main = new MainWindow({}, overlay, settings);
    await Promise.resolve();
    assert.strictEqual(settings.get('monitorId'), null, 'the default is not a choice');

    settings.set('monitor', 1); // what the settings page sends
    assert.strictEqual(settings.get('monitorId'), 2);
    main.placeOverlay({width: 250, height: 200});
    assert.strictEqual(overlay.window.bounds.x, 1920);

    displays = [display(2, 1920), display(1, 0)];
    screen.emit('display-added');
    await settle();
    assert.strictEqual(settings.get('monitor'), 0);
    assert.strictEqual(settings.get('monitorId'), 2);
    assert.strictEqual(overlay.window.bounds.x, 1920);
});

test('an index saved by an older version is tied to its display at startup', async () => {
    screen.removeAllListeners();
    displays = [display(1, 0), display(2, 1920)];
    const settings = fakeSettings({monitor: 1});
    new MainWindow({}, overlayWith(settings), settings);
    await Promise.resolve();
    assert.strictEqual(settings.get('monitorId'), 2);
});
