const {test} = require('node:test');
const assert = require('node:assert');
const {computeOverlayPosition, overlayArea, presetToGlide, rotatedSize} = require('../src/core/overlay-position');

const workArea = {x: 0, y: 0, width: 1920, height: 1080};

function pos(overrides = {}) {
    return computeOverlayPosition({
        workArea,
        overlayWidth: 320,
        overlayHeight: 320,
        position: "1",
        glideX: null,
        glideY: null,
        ...overrides
    });
}

test('unset glide follows the corner preset', () => {
    assert.deepStrictEqual(pos({position: "1"}), {x: 0, y: 0});
    assert.deepStrictEqual(pos({position: "2"}), {x: 1600, y: 0});
    assert.deepStrictEqual(pos({position: "3"}), {x: 0, y: 760});
    assert.deepStrictEqual(pos({position: "4"}), {x: 1600, y: 760});
});

test('numeric position preset behaves like its string form', () => {
    assert.deepStrictEqual(pos({position: 4}), pos({position: "4"}));
});

test('glide 0 and 100 land exactly on the work area edges', () => {
    assert.deepStrictEqual(pos({glideX: 0, glideY: 0}), {x: 0, y: 0});
    assert.deepStrictEqual(pos({glideX: 100, glideY: 100}), {x: 1600, y: 760});
});

test('glide positions absolutely across the free space', () => {
    assert.deepStrictEqual(pos({glideX: 50, glideY: 25}), {x: 800, y: 190});
});

test('glide overrides the corner preset entirely', () => {
    assert.deepStrictEqual(pos({position: "4", glideX: 0, glideY: 0}), {x: 0, y: 0});
    assert.deepStrictEqual(pos({position: "4", glideX: 50, glideY: 50}), {x: 800, y: 380});
});

test('per-axis fallback: only the unset axis follows the preset', () => {
    assert.deepStrictEqual(pos({position: "4", glideX: 50, glideY: null}), {x: 800, y: 760});
});

test('work area offsets (secondary monitors, taskbars) are respected', () => {
    const wa = {x: 1920, y: 40, width: 1920, height: 1040};
    const p = computeOverlayPosition({
        workArea: wa, overlayWidth: 320, overlayHeight: 320,
        position: "1", glideX: 100, glideY: 100
    });
    assert.deepStrictEqual(p, {x: 1920 + 1600, y: 40 + 720});
});

test('overlay larger than the work area pins to the work area origin', () => {
    const p = computeOverlayPosition({
        workArea, overlayWidth: 2500, overlayHeight: 1500,
        position: "4", glideX: 100, glideY: 100
    });
    assert.deepStrictEqual(p, {x: 0, y: 0});
});

test('garbage glide values fall back to the preset corner', () => {
    assert.deepStrictEqual(pos({position: "2", glideX: "abc", glideY: undefined}), {x: 1600, y: 0});
    assert.deepStrictEqual(pos({position: "3", glideX: null, glideY: NaN}), {x: 0, y: 760});
});

test('out-of-range glide values are clamped to 0..100', () => {
    assert.deepStrictEqual(pos({glideX: 250, glideY: -250}), {x: 1600, y: 0});
});

test('rotatedSize: 0 and 180 degrees keep dimensions, 90/270 swap them', () => {
    assert.deepStrictEqual(rotatedSize({width: 300, height: 200, rotation: 0}), {width: 300, height: 200});
    assert.deepStrictEqual(rotatedSize({width: 300, height: 200, rotation: 180}), {width: 300, height: 200});
    assert.deepStrictEqual(rotatedSize({width: 300, height: 200, rotation: 90}), {width: 200, height: 300});
    assert.deepStrictEqual(rotatedSize({width: 300, height: 200, rotation: 270}), {width: 200, height: 300});
});

test('rotatedSize: 45 degrees on a square grows to its diagonal', () => {
    const d = rotatedSize({width: 100, height: 100, rotation: 45});
    assert.strictEqual(d.width, Math.round(100 * Math.SQRT2));
    assert.strictEqual(d.height, Math.round(100 * Math.SQRT2));
});

test('rotatedSize: garbage rotation means no rotation', () => {
    assert.deepStrictEqual(rotatedSize({width: 300, height: 200, rotation: null}), {width: 300, height: 200});
    assert.deepStrictEqual(rotatedSize({width: 300, height: 200, rotation: "abc"}), {width: 300, height: 200});
});

test('presetToGlide maps corners and defaults to top-left', () => {
    assert.deepStrictEqual(presetToGlide("2"), {x: 100, y: 0});
    assert.deepStrictEqual(presetToGlide(3), {x: 0, y: 100});
    assert.deepStrictEqual(presetToGlide("bogus"), {x: 0, y: 0});
});

test('overlayAlign hugs the snapped edges', () => {
    const {overlayAlign} = require('../src/core/overlay-position');
    assert.deepStrictEqual(overlayAlign({position: "1", glideX: 0, glideY: 0}), {x: 'start', y: 'start'});
    assert.deepStrictEqual(overlayAlign({position: "1", glideX: 100, glideY: 100}), {x: 'end', y: 'end'});
    assert.deepStrictEqual(overlayAlign({position: "4", glideX: null, glideY: null}), {x: 'end', y: 'end'});
    assert.deepStrictEqual(overlayAlign({position: "2", glideX: 40, glideY: null}), {x: 'center', y: 'start'});
    assert.deepStrictEqual(overlayAlign({position: "1", glideX: 0, glideY: 0, draggable: true}), {x: 'center', y: 'center'});
});

// Issue #32: 1080p | 1440p | 1200p on KDE/XWayland. Chromium's X11 work area
// for the 1440p display came out ~1036 px tall, so bottom presets floated.
test('overlayArea uses full bounds on multi-monitor Linux', () => {
    const display = {
        bounds: {x: 1920, y: 0, width: 2560, height: 1440},
        workArea: {x: 1920, y: 0, width: 2560, height: 1036}
    };
    assert.deepStrictEqual(overlayArea(display, {platform: 'linux', displayCount: 3}), display.bounds);
    const {y} = computeOverlayPosition({
        workArea: overlayArea(display, {platform: 'linux', displayCount: 3}),
        overlayWidth: 320, overlayHeight: 320, position: "3", glideX: null, glideY: null
    });
    assert.strictEqual(y, 1440 - 320);
});

test('overlayArea keeps the work area on Windows and single-monitor Linux', () => {
    const display = {
        bounds: {x: 0, y: 0, width: 1920, height: 1080},
        workArea: {x: 0, y: 0, width: 1920, height: 1040}
    };
    assert.deepStrictEqual(overlayArea(display, {platform: 'win32', displayCount: 3}), display.workArea);
    assert.deepStrictEqual(overlayArea(display, {platform: 'linux', displayCount: 1}), display.workArea);
});

test('resolveDisplayIndex follows the saved display id across a reorder', () => {
    const {resolveDisplayIndex} = require('../src/core/overlay-position');
    const displays = [{id: 30}, {id: 10}, {id: 20}];
    assert.strictEqual(resolveDisplayIndex(displays, {id: 10, index: 0}), 1);
    // Old settings: index only, also stored as a string
    assert.strictEqual(resolveDisplayIndex(displays, {id: null, index: 2}), 2);
    assert.strictEqual(resolveDisplayIndex(displays, {id: undefined, index: '1'}), 1);
    // Display unplugged: index, then the first one
    assert.strictEqual(resolveDisplayIndex(displays, {id: 99, index: 1}), 1);
    assert.strictEqual(resolveDisplayIndex(displays, {id: 99, index: 7}), 0);
    assert.strictEqual(resolveDisplayIndex(displays, {id: null, index: 'x'}), 0);
});

test('clampToAreas only moves a rectangle that is off every display', () => {
    const {clampToAreas} = require('../src/core/overlay-position');
    const areas = [{x: 0, y: 0, width: 1920, height: 1080}, {x: 1920, y: 200, width: 1280, height: 720}];
    const at = (x, y) => clampToAreas({x, y, width: 250, height: 200}, areas);
    assert.deepStrictEqual(at(100, 100), {x: 100, y: 100});
    assert.deepStrictEqual(at(-200, 100), {x: -200, y: 100});
    assert.deepStrictEqual(at(1800, 150), {x: 1800, y: 150});
    assert.deepStrictEqual(at(5000, 300), {x: 2950, y: 300});
    assert.deepStrictEqual(at(-900, -900), {x: 0, y: 0});
    assert.deepStrictEqual(at(2500, 1000), {x: 2500, y: 720});
    // Touching the edge from outside shows nothing
    assert.deepStrictEqual(at(-250, 0), {x: 0, y: 0});
    assert.deepStrictEqual(clampToAreas({x: 5, y: 6, width: 1, height: 1}, []), {x: 5, y: 6});
});
