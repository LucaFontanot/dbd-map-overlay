const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadServices} = require('./load-services');

async function started() {
    const app = loadServices();
    await app.settings.init();
    app.player.listen();
    return app;
}

test('a creator change does not replace a custom map with an older one', async () => {
    const {player, catalog} = await started();
    await catalog.load();
    await player.sendMap('/A/R/Coal Tower.png', 'standard');
    await player.sendMap('/mine.png', 'custom');
    await player.onCreatorLayoutChanged('B');
    assert.equal(player.state.lastMap, '/mine.png');
});

test('a hotkey pressed before the catalog is loaded waits, and finds a renamed file', async () => {
    const {player, catalog, emit} = await started();
    const pressed = emit('hotkey-pressed', 'B/R/Coal Tower - Istari.png');
    await catalog.load();
    await pressed;
    assert.equal(player.state.lastMap, '/B/R/Coal Tower.png');
});

test('a hotkey for a deleted map tells the user', async () => {
    const {player, catalog, emit, ui} = await started();
    await catalog.load();
    await emit('hotkey-pressed', 'A/Elsewhere/Zzyzx.png');
    assert.equal(player.state.lastMap, '');
    assert.match(ui.snackbar.text, /Zzyzx/);
});

test('gallery thumbnails are empty until built, then fall back to the full image', async () => {
    const {catalog} = await started();
    await catalog.load();
    assert.equal(catalog.thumbUrl('/A/R/Coal Tower.png'), '');
    // No createImageBitmap here: every decode fails
    await catalog.buildThumbnails();
    assert.equal(catalog.thumbUrl('/A/R/Coal Tower.png'), 'dbd-img://photo/A/R/Coal%20Tower.png');
});
