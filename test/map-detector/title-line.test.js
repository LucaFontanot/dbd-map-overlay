const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { findTitleLine, titleRoi } = require('../../src/core/map-detector/title-line');
const { missingModelsReason, createOcrService, loadFixture } = require('../helpers/ocr');

const FIXTURES = path.join(__dirname, '..', 'fixtures', 'map-detector');

/** The title fixtures are the bottom-left part of a 4K capture: put them back in place. */
async function introFrame(name) {
    const crop = await loadFixture(name);
    const width = 3840, height = 2160;
    const data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < crop.height; y++) {
        crop.data.copy(data, (height - crop.height + y) * width * 4, y * crop.width * 4, (y + 1) * crop.width * 4);
    }
    return { data, width, height, channels: 4 };
}

test('finds the rule under the map name on real intros', async () => {
    for (const name of ['map-name-crop-forgotten-ruins.png', 'map-name-crop-freddy-fazbears-pizza.png']) {
        const line = findTitleLine(await introFrame(name));
        assert.ok(line, name);
        assert.ok(Math.abs(line.y - 1970) <= 6, `${name}: rule at ${line.y}`);
    }
});

test('no other screen of the game shows one', async () => {
    const screens = fs.readdirSync(FIXTURES).filter(f => f.endsWith('.png') && !f.startsWith('map-name-crop'));
    assert.ok(screens.length > 10);
    for (const name of screens) assert.equal(findTitleLine(await loadFixture(name)), null, name);
});

test('every resolution and HUD scale (issue #52: 80% at 1080p)', () => {
    for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080], [1920, 1200], [2560, 1440], [3440, 1440], [3840, 2160]]) {
        for (const scale of [0.7, 0.8, 0.9, 1]) {
            const unit = height * scale;
            const data = Buffer.alloc(width * height * 4, 70);
            const y = Math.round(height - unit * 0.088);
            const x0 = Math.round(unit * 0.082), x1 = Math.round(x0 + unit * 0.593);
            for (let row = y; row < y + Math.max(1, Math.round(unit * 0.002)); row++) data.fill(210, (row * width + x0) * 4, (row * width + x1) * 4);
            const frame = { data, width, height, channels: 4 };
            const line = findTitleLine(frame);
            const label = `${width}x${height} @ ${scale}`;
            assert.ok(line, label);
            assert.ok(Math.abs(line.y - y) <= 2, label);
            const roi = titleRoi(line, frame);
            assert.ok(roi.x >= 0 && roi.y >= 0 && roi.x + roi.width <= 1.0001 && roi.y + roi.height <= 1.0001, label);
            assert.ok(roi.y * height < y - unit * 0.09, `${label}: room for two text lines`);
        }
    }
});

test('the crop around the rule holds map and realm', async (t) => {
    const reason = missingModelsReason();
    if (reason) return t.skip(reason);
    const ocr = createOcrService();
    t.after(() => ocr.close());
    const frame = await introFrame('map-name-crop-forgotten-ruins.png');
    const { items } = await ocr.recognize(frame, { roi: titleRoi(findTitleLine(frame), frame), maxHeight: 224, detectSide: 800 });
    assert.deepEqual(items.map(i => i.text), ['FORGOTTEN RUINS', 'THE DECIMATED BORGO']);
});
