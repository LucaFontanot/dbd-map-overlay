'use strict';

/**
 * Frame helpers shared by the OCR service and the screen-state checks.
 *
 * A frame is a raw capture `{data, width, height, channels}` straight from the
 * window grab (RGBA). Everything here is plain JavaScript on purpose: sharp's
 * libvips clashes with the GLib that Electron links on Linux and used to crash
 * the app, and cropping raw pixels needs no image library anyway. Encoded
 * images (test fixtures, the dev CLI) are decoded by scripts/lib/load-frame.js.
 */

/**
 * Turns a fractional ROI into a pixel rectangle that always lies inside the
 * frame. The origin is floored and the size clamped to what is left of the
 * frame: rounding both (the old code) pushed left+width one pixel past the edge
 * at widths like 1366 with x=0.75.
 *
 * width/height default to "the rest of the frame", so {x: 0.75, y: 0.9} is the
 * bottom-right corner.
 *
 * @param {number} frameWidth
 * @param {number} frameHeight
 * @param {{x?: number, y?: number, width?: number, height?: number}} roi
 * @returns {{left: number, top: number, width: number, height: number}}
 */
function cropRect(frameWidth, frameHeight, roi) {
    const clamp01 = v => Math.min(Math.max(v || 0, 0), 1);
    const x = clamp01(roi.x);
    const y = clamp01(roi.y);
    const boxWidth = roi.width ?? (1 - x);
    const boxHeight = roi.height ?? (1 - y);
    const left = Math.min(Math.floor(frameWidth * x), Math.max(0, frameWidth - 1));
    const top = Math.min(Math.floor(frameHeight * y), Math.max(0, frameHeight - 1));
    return {
        left,
        top,
        width: Math.max(1, Math.min(Math.round(frameWidth * boxWidth), frameWidth - left)),
        height: Math.max(1, Math.min(Math.round(frameHeight * boxHeight), frameHeight - top)),
    };
}

/**
 * Crops a frame into the raw RGB pixels the OCR runtime expects, shrinking the
 * crop by area averaging when it is taller than maxHeight. The game scales its
 * text with the resolution, so a 4K crop only makes the OCR slower.
 * @param {{data: Uint8Array, width: number, height: number, channels?: number}} frame
 * @param {{x: number, y: number, width?: number, height?: number}} [roi]
 * @param {number} [maxHeight] output height limit in pixels
 * @returns {{width: number, height: number, data: Uint8Array}}
 */
function framePixels(frame, roi, maxHeight) {
    const channels = frame.channels || 4;
    const src = frame.data;
    const { left, top, width, height } = cropRect(frame.width, frame.height, roi || {});
    const stride = frame.width * channels;

    if (!maxHeight || height <= maxHeight) {
        const out = new Uint8Array(width * height * 3);
        for (let y = 0, o = 0; y < height; y++) {
            let p = (top + y) * stride + left * channels;
            for (let x = 0; x < width; x++, p += channels) {
                out[o++] = src[p];
                out[o++] = src[p + 1];
                out[o++] = src[p + 2];
            }
        }
        return { width, height, data: out };
    }

    const outHeight = maxHeight;
    const outWidth = Math.max(1, Math.round(width * outHeight / height));
    const out = new Uint8Array(outWidth * outHeight * 3);
    // Horizontal then vertical weights of a box filter, pixel edges included.
    const xSpans = spans(width, outWidth);
    const ySpans = spans(height, outHeight);
    const row = new Float32Array(outWidth * 3);
    for (let oy = 0; oy < outHeight; oy++) {
        row.fill(0);
        const { from, weights } = ySpans[oy];
        for (let k = 0; k < weights.length; k++) {
            const base = (top + from + k) * stride + left * channels;
            const wy = weights[k];
            for (let ox = 0, o = 0; ox < outWidth; ox++, o += 3) {
                const span = xSpans[ox];
                let p = base + span.from * channels;
                let r = 0, g = 0, b = 0;
                for (let i = 0; i < span.weights.length; i++, p += channels) {
                    const wx = span.weights[i];
                    r += src[p] * wx;
                    g += src[p + 1] * wx;
                    b += src[p + 2] * wx;
                }
                row[o] += r * wy;
                row[o + 1] += g * wy;
                row[o + 2] += b * wy;
            }
        }
        const base = oy * outWidth * 3;
        for (let i = 0; i < row.length; i++) out[base + i] = row[i] + 0.5;
    }
    return { width: outWidth, height: outHeight, data: out };
}

/** Source range and normalised weights covered by each output pixel of a box filter. */
function spans(size, outSize) {
    const ratio = size / outSize;
    return Array.from({ length: outSize }, (_, i) => {
        const start = i * ratio;
        const end = Math.min(size, start + ratio);
        const from = Math.floor(start);
        const to = Math.min(size, Math.ceil(end - 1e-6));
        const weights = [];
        for (let s = from; s < to; s++) weights.push((Math.min(s + 1, end) - Math.max(s, start)) / (end - start));
        return { from, weights };
    });
}

/**
 * Whether a capture carries no picture: every sampled pixel (nearly) the same.
 * Exclusive fullscreen games can hand a window grab a solid black image.
 * @returns {boolean}
 */
function isBlankFrame(frame) {
    const channels = frame.channels || 4;
    const { data, width, height } = frame;
    const stepX = Math.max(1, Math.floor(width / 160));
    const stepY = Math.max(1, Math.floor(height / 90));
    let min = 255, max = 0;
    for (let y = 0; y < height; y += stepY) {
        for (let x = 0; x < width; x += stepX) {
            const p = (y * width + x) * channels;
            const luma = (data[p] + 2 * data[p + 1] + data[p + 2]) >> 2;
            if (luma < min) min = luma;
            if (luma > max) max = luma;
            if (max - min > 6) return false;
        }
    }
    return true;
}

module.exports = { cropRect, framePixels, isBlankFrame };
