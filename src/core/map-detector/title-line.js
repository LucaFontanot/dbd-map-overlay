'use strict';

/**
 * Finds the thin horizontal rule the game draws between the MAP name (above)
 * and the REALM name (below) in the match intro, bottom-left of the screen.
 *
 * That rule is the cheapest reliable sign that a title is on screen: it does not
 * depend on the language, the font or the loading screen that came before, and
 * scanning for it costs a few milliseconds of plain JavaScript instead of an OCR
 * pass. It is only a trigger: a plank or a fence that looks like a rule costs one
 * small OCR read, which then matches no map.
 *
 * All sizes are fractions of the frame HEIGHT, the way the game scales its HUD,
 * so 16:9, ultrawide and every HUD Scale setting share the same numbers.
 * Measured on real captures at HUD scale 100: rule at x 0.082, length 0.593,
 * 0.088 above the bottom edge, about 0.002 thick.
 */

const SCAN = {
    top: 0.60,          // rows above this never hold the title, even on two lines
    bottom: 0.985,
    right: 0.95,        // columns scanned, from the left edge
    maxStart: 0.20,     // the rule starts near the left edge
    minLength: 0.32,    // 0.593 at scale 100, about 0.41 at scale 70
};
const RIDGE_OFFSET = 0.0045;  // compare a row with the rows this far above and below
const RIDGE_CONTRAST = 14;    // luma steps the rule must stand out by
const MIN_DENSITY = 0.72;     // share of the run that must stand out (grass crosses it)
const MAX_GAP = 0.045;        // longest interruption inside one run
const MAX_COLUMNS = 640;      // columns sampled, whatever the capture width

/**
 * @param {{data: Uint8Array, width: number, height: number, channels?: number}} frame raw capture
 * @returns {{x: number, y: number, length: number, density: number}|null} in frame pixels
 */
function findTitleLine(frame) {
    const { data, width, height } = frame;
    const channels = frame.channels || 4;
    const top = Math.floor(height * SCAN.top);
    const bottom = Math.min(height, Math.floor(height * SCAN.bottom));
    const right = Math.min(width, Math.floor(height * SCAN.right));
    const step = Math.max(1, Math.floor(right / MAX_COLUMNS));
    const columns = Math.floor(right / step);
    const rows = bottom - top;
    if (rows < 20 || columns < 40) return null;

    const luma = new Uint8Array(rows * columns);
    for (let r = 0, out = 0; r < rows; r++) {
        let p = (top + r) * width * channels;
        for (let c = 0; c < columns; c++, p += step * channels) {
            luma[out++] = (data[p] + 2 * data[p + 1] + data[p + 2]) >> 2;
        }
    }

    const offset = Math.max(3, Math.round(height * RIDGE_OFFSET));
    const maxGap = Math.max(2, Math.round(height * MAX_GAP / step));
    const maxStart = height * SCAN.maxStart / step;
    const minLength = height * SCAN.minLength / step;

    let best = null;
    for (let r = offset; r < rows - offset; r++) {
        const row = r * columns;
        const above = row - offset * columns;
        const below = row + offset * columns;
        let start = -1, last = -1, hits = 0;
        const close = () => {
            if (start < 0) return;
            const length = last - start + 1;
            const density = hits / length;
            if (start <= maxStart && length >= minLength && density >= MIN_DENSITY && (!best || hits > best.hits)) {
                best = { hits, density, r, start, length };
            }
        };
        for (let c = 0; c < columns; c++) {
            const v = luma[row + c];
            if (v - luma[above + c] < RIDGE_CONTRAST || v - luma[below + c] < RIDGE_CONTRAST) continue;
            if (start >= 0 && c - last > maxGap) {
                close();
                start = -1;
            }
            if (start < 0) {
                if (c > maxStart) break;
                start = c;
                hits = 0;
            }
            last = c;
            hits++;
        }
        close();
    }
    if (!best) return null;
    return { x: best.start * step, y: top + best.r, length: best.length * step, density: best.density };
}

/**
 * The fractional crop holding the title around a rule: two text lines above it
 * (long names wrap at high HUD scales) and the realm below it.
 * @returns {{x: number, y: number, width: number, height: number}} fractions of the frame
 */
function titleRoi(line, frame) {
    const scale = line.length / 0.593; // pixels of a 1.0-high frame at this HUD scale
    const y0 = Math.max(0, line.y - scale * 0.125);
    const y1 = Math.min(frame.height, line.y + scale * 0.052);
    const x0 = Math.max(0, line.x - scale * 0.03);
    const x1 = Math.min(frame.width, Math.max(line.x + line.length * 1.5, frame.height * 0.6));
    return {
        x: x0 / frame.width,
        y: y0 / frame.height,
        width: (x1 - x0) / frame.width,
        height: (y1 - y0) / frame.height,
    };
}

module.exports = { findTitleLine, titleRoi };
