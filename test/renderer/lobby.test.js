const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadServices} = require('./load-services');

const M1 = '/A/R/Coal Tower.png';
const M2 = '/A/R/Blood Lodge.png';

/** A joined app plus the fake server's state. */
async function joined(handlers = {}) {
    const server = {ok: true, type: 'standard', map: '', map64hash: '', rotation: 0, last_changer: 'peer'};
    const app = loadServices({
        'lobby-create': () => ({ok: true, id: 5, code: 123}),
        'lobby-get': () => ({...server}),
        'lobby-set-map': (id, map, type, rotation) => {
            Object.assign(server, {type, rotation, last_changer: 'me'});
            if (type === 'custom') Object.assign(server, {map64hash: `hash-${map}`, image: map});
            else server.map = map;
            return {ok: true};
        },
        'lobby-custom-image': () => ({ok: true, map: server.image}),
        ...handlers,
    });
    await app.settings.init();
    await app.catalog.load();
    app.player.listen();
    await app.lobby.create();
    app.calls.length = 0;
    return {...app, server};
}

function deferred() {
    let resolve;
    const promise = new Promise((r) => {
        resolve = r;
    });
    return {promise, resolve};
}

test('a rotation-only change by a teammate re-renders the overlay without echoing', async () => {
    const {player, lobby, server, values, of} = await joined();
    await player.sendMap(M1, 'standard');
    const [maps, pushes] = [of('map-change').length, of('lobby-set-map').length];
    server.rotation = 90;
    await lobby.checkUpdate();
    assert.equal(values.rotation, 90);
    assert.deepEqual(of('map-change').slice(maps), [['map-change', M1, {fromDetector: true}]]);
    assert.equal(of('lobby-set-map').length, pushes);
});

test('the own pick is not re-applied by the next poll', async () => {
    const {player, lobby, of} = await joined();
    await player.sendMap(M1, 'standard', true, true);
    await lobby.checkUpdate();
    assert.equal(of('map-change').length, 1);
});

test('a teammate can re-pick the map shown before the own pick', async () => {
    const {player, lobby, server} = await joined();
    server.map = M1;
    await lobby.checkUpdate();
    await player.sendMap(M2, 'standard');
    server.map = M1;
    await lobby.checkUpdate();
    assert.equal(player.state.lastMap, M1);
});

test('a poll in flight during a local pick is discarded', async () => {
    const reply = deferred();
    let hold = false;
    const {player, lobby} = await joined({
        'lobby-get': () => (hold ? reply.promise : {ok: true, type: 'standard', map: '', rotation: 0}),
    });
    hold = true;
    const poll = lobby.checkUpdate();
    await player.sendMap(M2, 'standard');
    reply.resolve({ok: true, type: 'standard', map: M1, rotation: 90});
    await poll;
    assert.equal(player.state.lastMap, M2);
});

test('a poll started while the pick is still uploading is skipped', async () => {
    const upload = deferred();
    const {player, lobby, server} = await joined({'lobby-set-map': () => upload.promise});
    server.map = M1;
    const pick = player.sendMap(M2, 'standard');
    await lobby.checkUpdate();
    assert.equal(player.state.lastMap, M2);
    upload.resolve({ok: true});
    await pick;
});

test('the own custom map is not downloaded back, a teammate\'s is', async () => {
    const {player, lobby, server, of} = await joined();
    await player.sendMap('/mine.png', 'custom');
    await lobby.checkUpdate();
    assert.equal(of('lobby-custom-image').length, 0);
    assert.equal(player.state.lastMap, '/mine.png');
    Object.assign(server, {map64hash: 'other', image: 'cGVlcg=='});
    await lobby.checkUpdate();
    assert.equal(player.state.lastMap, 'cGVlcg==');
});

test('hiding and showing is local: teammates keep their map', async () => {
    const {player, lobby, server, of} = await joined();
    Object.assign(server, {type: 'custom', map64hash: 'h', image: 'cGVlcg=='});
    await lobby.checkUpdate();
    await player.toggle();
    assert.equal(player.state.lastMap, '');
    // Rotating in Settings meanwhile must not blank them either
    await player.refresh({lobby: true});
    await player.toggle();
    assert.equal(player.state.lastMap, 'cGVlcg==');
    assert.equal(player.state.lastMapType, 'base64');
    assert.equal(of('lobby-set-map').length, 0);
});

test('leaving works when the server fails', async () => {
    for (const failure of [() => null, () => Promise.reject(new Error('offline'))]) {
        const {lobby} = await joined({'lobby-leave': failure});
        await lobby.leave();
        assert.equal(lobby.state.joined, false);
        assert.equal(lobby.state.id, 0);
    }
});

test('rejoining a lobby shows its custom image again', async () => {
    const {lobby, server, of} = await joined();
    Object.assign(server, {type: 'custom', map64hash: 'h', image: 'cGVlcg=='});
    await lobby.checkUpdate();
    await lobby.leave();
    await lobby.create();
    assert.equal(of('map-change').length, 2);
});

test('rotation changed during the overlay preview reaches the lobby', async () => {
    const {player, settings, of} = await joined();
    await player.sendMap(M1, 'standard');
    player.startPreview();
    await settings.set('rotation', 45);
    await player.refresh({lobby: true});
    assert.deepEqual(of('lobby-set-map').at(-1), ['lobby-set-map', 5, M1, 'standard', 45]);
});
