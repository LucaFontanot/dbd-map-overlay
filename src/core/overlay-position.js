// Pure positioning math for the overlay window, kept out of main-window.js
// so it can be unit tested without Electron.

// Glide percentages place the overlay absolutely across the free space left
// around it: 0 = left/top edge of the work area, 100 = right/bottom edge.
// They exist as a mouse-free alternative to click-to-drag, which relies on
// window moves that don't work on Wayland.

// The corner preset from settings (1 TL, 2 TR, 3 BL, 4 BR) expressed as
// glide percentages -- stored sometimes as a number (default config) and
// sometimes as a string (select element). Unknown values mean top-left.
const PRESET_GLIDE = {
    "1": {x: 0, y: 0},
    "2": {x: 100, y: 0},
    "3": {x: 0, y: 100},
    "4": {x: 100, y: 100}
};

function presetToGlide(position) {
    return PRESET_GLIDE[String(position)] || PRESET_GLIDE["1"];
}

function clampPercent(value, fallback) {
    const n = parseFloat(value);
    // null/garbage glide falls back to the corner preset, so installs that
    // predate the sliders keep the corner they had picked
    if (!Number.isFinite(n)) return fallback;
    return Math.min(100, Math.max(0, n));
}

function computeOverlayPosition({workArea, overlayWidth, overlayHeight, position, glideX, glideY}) {
    const freeW = Math.max(0, workArea.width - overlayWidth);
    const freeH = Math.max(0, workArea.height - overlayHeight);
    const preset = presetToGlide(position);
    const gx = clampPercent(glideX, preset.x);
    const gy = clampPercent(glideY, preset.y);
    return {
        x: workArea.x + Math.round(gx / 100 * freeW),
        y: workArea.y + Math.round(gy / 100 * freeH)
    };
}

// The rectangle the overlay is placed in. Normally the display's work area
// (screen minus taskbar/panels). On Linux with several monitors that is not
// trustworthy: under X11/XWayland Chromium derives it from the single
// desktop-wide _NET_WORKAREA, so a panel strut on a shorter monitor cuts the
// bottom off a taller one (1080p + 1440p side by side: bottom presets land
// ~400 px above the real corner, issue #32). The game runs fullscreen over
// the panels anyway, so the full display bounds are the right box there.
function overlayArea(display, {platform, displayCount} = {}) {
    if (platform === 'linux' && displayCount > 1 && display.bounds) return display.bounds;
    return display.workArea || display.bounds;
}

// Which window edge the map hugs on each axis. On fractional display scaling
// Electron rounds the window outward, so it comes out a pixel or two larger
// than asked; a centered map would then never touch the edge it was snapped
// to. Hugging that edge puts the slack on the far side instead. A dragged
// overlay has no snapped edge and stays centered.
function overlayAlign({position, glideX, glideY, draggable}) {
    if (draggable) return {x: 'center', y: 'center'};
    const preset = presetToGlide(position);
    const edge = (glide) => glide <= 0 ? 'start' : glide >= 100 ? 'end' : 'center';
    return {
        x: edge(clampPercent(glideX, preset.x)),
        y: edge(clampPercent(glideY, preset.y))
    };
}

// Bounding box of a width x height image rotated by `rotation` degrees, so
// the overlay window can be sized to fit any angle without clipping corners.
function rotatedSize({width, height, rotation}) {
    const a = (parseFloat(rotation) || 0) * Math.PI / 180;
    const cos = Math.abs(Math.cos(a));
    const sin = Math.abs(Math.sin(a));
    return {
        width: Math.round(width * cos + height * sin),
        height: Math.round(width * sin + height * cos)
    };
}

// Index of the display the overlay goes on. The display id is tried first: the
// array order changes when a monitor is docked or reordered. A saved index
// without an id (older installs) or an id that is gone falls back to the index.
function resolveDisplayIndex(displays, {id, index} = {}) {
    const byId = id === null || id === undefined ? -1 : displays.findIndex(d => String(d.id) === String(id));
    if (byId !== -1) return byId;
    const n = parseInt(index);
    return displays[n] ? n : 0;
}

// Pulls a rectangle that is entirely outside every area into the nearest one;
// anything still partly visible stays exactly where the user dragged it.
function clampToAreas(rect, areas) {
    let nearest = null;
    for (const area of areas) {
        const dx = Math.max(area.x - (rect.x + rect.width), rect.x - (area.x + area.width));
        const dy = Math.max(area.y - (rect.y + rect.height), rect.y - (area.y + area.height));
        if (dx < 0 && dy < 0) return {x: rect.x, y: rect.y};
        const distance = Math.hypot(Math.max(0, dx), Math.max(0, dy));
        if (!nearest || distance < nearest.distance) nearest = {area, distance};
    }
    if (!nearest) return {x: rect.x, y: rect.y};
    const {area} = nearest;
    return {
        x: Math.max(area.x, Math.min(rect.x, area.x + area.width - rect.width)),
        y: Math.max(area.y, Math.min(rect.y, area.y + area.height - rect.height))
    };
}

module.exports = {clampToAreas, computeOverlayPosition, overlayAlign, overlayArea, presetToGlide, resolveDisplayIndex, rotatedSize};
