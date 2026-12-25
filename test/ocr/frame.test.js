const { test } = require('node:test');
const assert = require('node:assert/strict');
const { loadFixture } = require('../helpers/ocr');
const { cropRect, framePixels, isBlankFrame } = require('../../src/core/ocr/frame');
const { MAP_NAME_ROI } = require('../../src/core/map-detector/rois');
const { ROI: ENDGAME_ROI } = require('../../src/core/map-detector/endgame-detector');
const { ROI: LOBBY_ROI } = require('../../src/core/map-detector/lobby-classifier');

// Window sizes that broke the old Math.round(left)+Math.round(width) crop (widths
// ≡ 2 mod 4 with x = 0.75 overshoot by one pixel) plus odd windowed sizes.
const SIZES = [[1366, 768], [1366, 705], [1858, 1046], [1002, 601], [1920, 1080], [3840, 2160], [7, 5]];
const ROIS = {
    'map name': MAP_NAME_ROI,
    endgame: ENDGAME_ROI,
    'endgame (implicit size)': { x: ENDGAME_ROI.x, y: ENDGAME_ROI.y },
    lobby: LOBBY_ROI,
};

test('crop rectangles always lie inside the frame, for every ROI the detector uses', () => {
    for (const [width, height] of SIZES) {
        for (const [name, roi] of Object.entries(ROIS)) {
            const rect = cropRect(width, height, roi);
            const label = `${name} @ ${width}x${height}: ${JSON.stringify(rect)}`;
            assert.ok(rect.left >= 0 && rect.top >= 0, label);
            assert.ok(rect.width >= 1 && rect.height >= 1, label);
            assert.ok(rect.left + rect.width <= width, `${label} overflows horizontally`);
            assert.ok(rect.top + rect.height <= height, `${label} overflows vertically`);
        }
    }
});

test('1366x768 endgame corner: the case that threw "bad extract area"', () => {
    assert.deepEqual(cropRect(1366, 768, ENDGAME_ROI), { left: 1024, top: 691, width: 342, height: 77 });
});

test('crops to RGB, alpha removed, for every window size', () => {
    for (const [width, height] of SIZES) {
        const frame = { data: Buffer.alloc(width * height * 4, 128), width, height, channels: 4 };
        for (const [name, roi] of Object.entries(ROIS)) {
            const expected = cropRect(width, height, roi);
            const pixels = framePixels(frame, roi);
            assert.equal(pixels.width, expected.width, `${name} @ ${width}x${height}`);
            assert.equal(pixels.height, expected.height, `${name} @ ${width}x${height}`);
            assert.equal(pixels.data.length, expected.width * expected.height * 3);
        }
    }
});

test('shrinking averages every source pixel and keeps the aspect ratio', () => {
    // 8x4 checkerboard of black and white: any average over whole pixels is mid grey.
    const width = 8, height = 4;
    const data = Buffer.alloc(width * height * 4, 255);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if ((x + y) % 2) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    const small = framePixels({ data, width, height, channels: 4 }, { x: 0, y: 0 }, 2);
    assert.deepEqual([small.width, small.height], [4, 2]);
    for (const value of small.data) assert.ok(Math.abs(value - 128) <= 1, `got ${value}`);
    // Non-integer ratios must not drift outside 0-255 or read past the edge.
    const white = framePixels({ data: Buffer.alloc(1366 * 768 * 4, 255), width: 1366, height: 768, channels: 4 }, MAP_NAME_ROI, 97);
    assert.ok(white.data.every(v => v === 255));
});

test('isBlankFrame: solid captures only', async () => {
    const solid = { data: Buffer.alloc(320 * 180 * 4, 0), width: 320, height: 180, channels: 4 };
    assert.equal(isBlankFrame(solid), true);
    assert.equal(isBlankFrame(await loadFixture('loading-screen-70.png')), false);
});
