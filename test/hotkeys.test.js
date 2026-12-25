const {test, after} = require('node:test');
const assert = require('node:assert');
const {EventEmitter} = require('events');
const fs = require('fs');
const os = require('os');
const path = require('path');

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dbd-hotkeys-'));
after(() => fs.rmSync(userData, {recursive: true, force: true}));

const ipcMain = new EventEmitter();
ipcMain.handle = () => {};
const registered = new Set();
const takenByOthers = new Set();
const globalShortcut = {
    register(accelerator) {
        if (accelerator.includes('Arrow')) throw new Error('conversion failure');
        if (registered.has(accelerator) || takenByOthers.has(accelerator)) return false;
        registered.add(accelerator);
        return true;
    },
    unregisterAll: () => registered.clear(),
};
const id = require.resolve('electron');
require.cache[id] = {id, filename: id, loaded: true, exports: {ipcMain, globalShortcut, app: {getPath: () => userData}}};
const Hotkeys = require('../src/core/hotkeys');

function setup() {
    ipcMain.removeAllListeners();
    takenByOthers.clear();
    const settings = new EventEmitter();
    settings.values = {hotkeyToggleMap: 'CommandOrControl+H'};
    settings.get = (key) => settings.values[key];
    settings.set = (key, value) => { settings.values[key] = value; };
    const messages = [];
    new Hotkeys({send: () => {}, sendUpdate: (m) => messages.push(m)}, settings).loadKeys();
    const save = (accelerator) => {
        messages.length = 0;
        ipcMain.emit('save-system-hotkey', {}, {actionId: 'toggle-map', accelerator});
        return messages.at(-1);
    };
    return {settings, messages, save};
}

test('a rejected system hotkey keeps the previous one registered', () => {
    const {settings, save} = setup();
    takenByOthers.add('CommandOrControl+J');
    for (const bad of ['CommandOrControl+J', 'CommandOrControl+ArrowUp']) {
        assert.match(save(bad), /^Failed to register/);
        assert.strictEqual(settings.get('hotkeyToggleMap'), 'CommandOrControl+H');
        assert.ok(registered.has('CommandOrControl+H'));
    }
});

test('an accepted system hotkey replaces the previous one', () => {
    const {settings, save} = setup();
    for (const key of ['Up', 'Down', 'Left', 'Right', 'Space', 'Plus', 'num0', 'num9', 'numadd', 'numsub', 'nummult', 'numdiv', 'numdec']) {
        const accelerator = `CommandOrControl+${key}`;
        assert.strictEqual(save(accelerator), 'System hotkey saved.');
        assert.strictEqual(settings.get('hotkeyToggleMap'), accelerator);
        assert.ok(registered.has(accelerator));
    }
    assert.ok(!registered.has('CommandOrControl+H'));
    // Saving the same one again is not a conflict with ourselves
    assert.strictEqual(save('CommandOrControl+numdec'), 'System hotkey saved.');
});

test('a reset to a default that is taken keeps the current hotkey', () => {
    const {settings, messages, save} = setup();
    save('CommandOrControl+K');
    takenByOthers.add('CommandOrControl+H');
    ipcMain.emit('reset-system-hotkey', {}, {actionId: 'toggle-map'});
    assert.match(messages.at(-1), /^Failed to register/);
    assert.strictEqual(settings.get('hotkeyToggleMap'), 'CommandOrControl+K');
});
