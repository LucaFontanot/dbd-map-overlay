const { test } = require('node:test');
const assert = require('node:assert/strict');
const { GameCapture, gameWindowScore, pickGameWindow } = require('../../src/core/capture/game-window');

const W = 1280, H = 720;
const picture = () => Buffer.from(Uint8Array.from({ length: W * H * 4 }, (_, i) => (i * 31) % 251));
const image = blank => ({ width: W, height: H, toRaw: async () => blank ? Buffer.alloc(W * H * 4) : picture() });

/** node-screenshots window stand-in; `props` may be changed while the test runs. */
function fakeWindow(props) {
    const w = { title: 'DeadByDaylight', appName: '', width: W, height: H, minimized: false, focused: true, blank: false, monitorGrabs: 0, ...props };
    const get = key => () => { if (w.gone) throw new Error('window is gone'); return w[key]; };
    return {
        props: w,
        title: get('title'), appName: get('appName'), width: get('width'), height: get('height'),
        isMinimized: get('minimized'), isFocused: get('focused'),
        captureImage: async () => { if (w.gone) throw new Error('window is gone'); return image(w.blank); },
        currentMonitor: () => ({ captureImage: async () => { w.monitorGrabs++; return image(false); } }),
    };
}
const native = windows => () => ({ Window: { all: () => windows } });

test('the game outranks everything that only mentions it', () => {
    assert.equal(gameWindowScore({ title: 'DeadByDaylight  ', appName: '' }), 2);
    assert.equal(gameWindowScore({ title: '', appName: 'steam_app_381210' }), 3);
    assert.equal(gameWindowScore({ title: 'x', appName: 'DeadByDaylight-Win64-Shipping.exe' }), 3);
    assert.equal(gameWindowScore({ title: 'Dead by Daylight - Twitch - Chrome', appName: 'chrome' }), 1);
    assert.equal(gameWindowScore({ title: 'DBD Map Overlay', appName: 'dbd-map-overlay' }), 0);
    const tab = { title: 'Dead by Daylight - Twitch', width: 3840, height: 2160 };
    const game = { title: 'DeadByDaylight', width: 1280, height: 720 };
    const splash = { title: 'DeadByDaylight', width: 700, height: 400 };
    assert.equal(pickGameWindow([tab, splash, game]).window, game);
    assert.equal(pickGameWindow([{ ...game, width: 300 }]), null);
});

test('a browser tab is dropped once the real game starts', async () => {
    const tab = fakeWindow({ title: 'Dead by Daylight - Twitch' });
    const windows = [tab];
    let now = 0;
    const capture = new GameCapture({ native: native(windows), platform: 'win32', now: () => now });
    await capture.grab();
    assert.equal(capture.status.title, 'Dead by Daylight - Twitch');
    windows.push(fakeWindow({ title: 'DeadByDaylight' }));
    now = 11000;
    await capture.grab();
    assert.equal(capture.status.title, 'DeadByDaylight');
});

test('reports missing and minimized, and recovers from a closed window', async () => {
    const windows = [];
    const capture = new GameCapture({ native: native(windows), platform: 'win32' });
    assert.equal(await capture.grab(), null);
    assert.equal(capture.status.state, 'missing');

    const first = fakeWindow({ minimized: true });
    windows.push(first);
    assert.equal(await capture.grab(), null);
    assert.equal(capture.status.state, 'minimized');

    first.props.gone = true;
    windows[0] = fakeWindow({});
    const frame = await capture.grab();
    assert.equal(capture.status.state, 'ok');
    assert.deepEqual([frame.width, frame.height, frame.channels], [W, H, 4]);
});

test('Windows: a window that stays blank is read from the monitor, only while focused', async () => {
    const game = fakeWindow({ blank: true });
    const capture = new GameCapture({ native: native([game]), platform: 'win32' });
    for (let i = 0; i < 3; i++) await capture.grab();
    assert.equal(capture.status.state, 'blank');
    assert.equal(game.props.monitorGrabs, 0);
    assert.ok(await capture.grab());
    assert.equal(capture.status.via, 'monitor');
    game.props.focused = false;
    assert.equal(await capture.grab(), null);
    assert.equal(game.props.monitorGrabs, 1, 'another app on screen must not be captured');
});

test('Linux: falls back to the X11 client when windows cannot be listed (niri, issue #60)', async () => {
    let listings = 0, connections = 0;
    const x11 = {
        closed: false,
        close() { this.closed = true; },
        windows: async () => [{ id: 7, title: 'DeadByDaylight', appName: 'steam_app_381210', width: W, height: H }],
        capture: async id => { assert.equal(id, 7); return { data: picture(), width: W, height: H, channels: 4 }; },
    };
    const capture = new GameCapture({
        platform: 'linux',
        native: () => ({ Window: { all() { listings++; throw new Error('_NET_CLIENT_LIST_STACKING not supported'); } } }),
        connectX11: async () => { connections++; return x11; },
    });
    assert.ok(await capture.grab());
    assert.ok(await capture.grab());
    assert.equal(capture.status.via, 'x11');
    assert.deepEqual([listings, connections], [1, 1]);
    capture.reset();
    assert.equal(x11.closed, true);
});

test('the install folder, opened first, gives way to the game', async () => {
    const windows = [fakeWindow({ title: 'Dead by Daylight', appName: 'Windows Explorer', width: 1900, height: 1000 })];
    let now = 0;
    const capture = new GameCapture({ native: native(windows), platform: 'win32', now: () => now });
    await capture.grab();
    windows.push(fakeWindow({ title: 'DeadByDaylight', appName: 'DeadByDaylight-Win64-Shipping' }));
    now = 11000;
    await capture.grab();
    assert.equal(capture.status.title, 'DeadByDaylight');
});

test('Windows: goes back to the window once it can be read again', async () => {
    const game = fakeWindow({ blank: true });
    let now = 0;
    const capture = new GameCapture({ native: native([game]), platform: 'win32', now: () => now });
    for (let i = 0; i < 4; i++) await capture.grab();
    assert.equal(capture.status.via, 'monitor');
    now = 11000;
    await capture.grab(); // still blank: one try, then the monitor again
    await capture.grab();
    assert.equal(capture.status.via, 'monitor');
    game.props.blank = false;
    now = 22000;
    await capture.grab();
    assert.deepEqual([capture.status.via, capture.status.state], ['window', 'ok']);
});

test('Windows: a small window is never read from the monitor', async () => {
    const game = fakeWindow({ blank: true, width: 800, height: 450 });
    const capture = new GameCapture({ native: native([game]), platform: 'win32' });
    for (let i = 0; i < 3; i++) await capture.grab();
    assert.equal(await capture.grab(), null);
    assert.notEqual(capture.status.state, 'ok');
});

test('a restarted game is found within the same grab', async () => {
    const list = [{ id: 7, title: 'DeadByDaylight', appName: 'steam_app_381210', width: W, height: H }];
    const x11 = {
        closed: false, close() {}, windows: async () => list,
        capture: async id => { if (id !== list[0].id) throw new Error('BadWindow'); return { data: picture(), width: W, height: H, channels: 4 }; },
    };
    const capture = new GameCapture({ platform: 'linux', native: () => ({ Window: { all() { throw new Error('no EWMH'); } } }), connectX11: async () => x11 });
    assert.ok(await capture.grab());
    list[0] = { ...list[0], id: 8 };
    assert.ok(await capture.grab());
});

test('an X11 connection that opens after a reset is closed', async () => {
    let open;
    let closed = false;
    const capture = new GameCapture({
        platform: 'linux',
        native: () => ({ Window: { all() { throw new Error('no EWMH'); } } }),
        connectX11: () => new Promise(resolve => { open = resolve; }),
    });
    const grab = capture.grab();
    await new Promise(setImmediate);
    capture.reset();
    open({ close() { closed = true; } });
    assert.equal(await grab, null);
    assert.equal(closed, true);
});
