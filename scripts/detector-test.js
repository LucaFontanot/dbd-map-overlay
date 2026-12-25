#!/usr/bin/env electron
'use strict';

/**
 * End-to-end check of the detector wiring, run under Electron:
 *
 *   npm run detector-test
 *
 * Real MapDetector (real i18n, real OCR engine, real state machine) driven by
 * scripted frames instead of a live game window. The frames are real captures:
 * a 4K loading screen (which has a filled progress bar, so the state machine
 * enters HUNTING), then a real map title where the game prints it in the intro
 * (the rule under it triggers the read), then a real endgame scoreboard.
 *
 * Requires the OCR models; set OCR_MODELS_DIR to reuse the ones the dev CLI
 * already downloaded, otherwise they are fetched into <userData>/ocr-models.
 */

const path = require('path');
const { app } = require('electron');
const { loadFrame } = require('./lib/load-frame');

global.dirname = path.join(__dirname, '..');
// Use the same userData directory as `yarn start` (Electron would otherwise pick
// its own name and download a second copy of the models into ~/.config/Electron).
app.setName(require(path.join(global.dirname, 'package.json')).name);

const FIXTURES = path.join(global.dirname, 'test', 'fixtures', 'map-detector');

/**
 * Intro frame: the title capture is the bottom-left part of a 4K screen, so it
 * goes back exactly where the game printed it. The rest stays black (no bar).
 */
async function mapIntroFrame() {
    const crop = await loadFrame(path.join(FIXTURES, 'map-name-crop-forgotten-ruins.png'));
    const width = 3840, height = 2160;
    const data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < crop.height; y++) {
        crop.data.copy(data, (height - crop.height + y) * width * 4, y * crop.width * 4, (y + 1) * crop.width * 4);
    }
    return { data, width, height, channels: 4 };
}

(async () => {
    const MapDetector = require(path.join(global.dirname, 'src', 'core', 'map-detector'));

    const settings = {
        values: { ocrLanguage: 'eng', detectInCustoms: true, mapDetection: true, endgameDetection: true },
        get(key) { return this.values[key] ?? null; },
        set(key, value) { this.values[key] = value; },
    };

    const events = [];
    const mainWindow = { send: (event, ...data) => { events.push([event, ...data]); console.log(`detector-test: ${event} ${JSON.stringify(data)}`); } };

    const detector = new MapDetector(mainWindow, settings);

    const loadingFrame = await loadFrame(path.join(FIXTURES, 'loading-screen-100.png'));
    const introFrame = await mapIntroFrame();
    const endgameFrame = await loadFrame(path.join(FIXTURES, 'endgame-public-scoreboard.png'));
    const frames = [loadingFrame, loadingFrame, loadingFrame, introFrame, introFrame, introFrame, endgameFrame, endgameFrame];
    let captures = 0;
    detector._captureDBD = async () => frames[Math.min(captures++, frames.length - 1)];

    console.log('detector-test: starting automatic detection (scripted frames)');
    await detector.startAutomatic();
    await detector.ocr.prepare('eng');

    const deadline = Date.now() + 60000;
    let detected = null;
    let cleared = false;
    let lastState = null;
    while (Date.now() < deadline && !cleared) {
        const state = detector._stateMachine?.state;
        if (state !== lastState) {
            console.log(`detector-test: state -> ${state}`);
            lastState = state;
        }
        if (!detected && events.some(([event]) => event === 'show-map-command')) {
            detected = events.find(([event]) => event === 'show-map-command')[1];
        }
        cleared = events.some(([event]) => event === 'map-detector-clear');
        await new Promise(r => setTimeout(r, 200));
    }

    await detector.stopAutomatic();

    console.log('\n=== detector-test results ===');
    console.log(`frames captured: ${captures}`);
    console.log(`map detected:    ${detected ?? '(none)'}`);
    console.log(`overlay cleared: ${cleared}`);
    const modelStatus = events.filter(([event]) => event === 'map-detector-model-status').map(([, status]) => status.state);
    console.log(`model status:    ${modelStatus.join(', ') || '(none)'}`);

    const ok = /(^|\/)Forgotten Ruins$/.test(detected || '') && cleared && modelStatus.includes('ready');
    console.log(ok ? 'OK' : 'FAILED');
    app.exit(ok ? 0 : 1);
})().catch(err => {
    console.error('detector-test failed:', err && err.stack || err);
    app.exit(1);
});

app.commandLine.appendSwitch('no-sandbox');
