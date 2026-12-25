'use strict';

/**
 * Decodes an image file (or buffer) into the raw RGBA frame shape the detector
 * works on. Dev tools and tests only: sharp must stay out of the Electron
 * process on Linux (see "No sharp inside Electron" in AGENTS.md).
 */

const sharp = require('sharp');

/** @param {string|Buffer|import('sharp').Sharp} image */
async function loadFrame(image) {
    const pipeline = typeof image === 'string' || Buffer.isBuffer(image) ? sharp(image) : image;
    const { data, info } = await pipeline.toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, width: info.width, height: info.height, channels: info.channels };
}

module.exports = { loadFrame };
