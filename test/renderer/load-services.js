// Runs the renderer services (ES modules, browser globals) under node:test.
// Every loadServices() call is a fresh app with a fake `window.dbd`.
const path = require('path');
const {buildSync} = require('esbuild');

const root = path.join(__dirname, '../..');
const services = path.join(root, 'src/renderer/main/services');
let code = null;

function bundle() {
    if (code) return code;
    code = buildSync({
        stdin: {
            contents: ['bridge', 'player', 'lobby', 'catalog', 'settings', 'hotkeys', 'ui']
                .map(name => `export * from './${name}.js';`).join('\n'),
            resolveDir: services,
        },
        bundle: true,
        write: false,
        format: 'cjs',
        platform: 'node',
        external: ['vue'],
        loader: {'.png': 'dataurl'},
        alias: {
            '@core': path.join(root, 'src/core'),
            '@shared': path.join(root, 'src/shared'),
            '@images': path.join(root, 'src/images'),
        },
    }).outputFiles[0].text;
    return code;
}

/**
 * @param {Object<string, Function>} handlers invoke channel → fake main handler
 * @returns services plus `calls` ([channel, ...args], invoke and send alike)
 *          and `emit(channel, ...args)` for main → renderer events
 */
function loadServices(handlers = {}) {
    const calls = [];
    const listeners = {};
    const values = {rotation: 0, preferredCreator: ''};
    const main = {
        'get-settings': () => ({...values}),
        'set-setting': (key, value) => {
            values[key] = value;
            return {...values};
        },
        'get-dir-photos': () => ['/A/R/Coal Tower.png', '/A/R/Blood Lodge.png', '/B/R/Coal Tower.png'],
        'get-custom-photos': () => ['/mine.png'],
        'read-custom-data': () => new Uint8Array([1, 2, 3]),
        'read-photo-data': () => new Uint8Array([1, 2, 3]),
        ...handlers,
    };
    const dbd = {
        async invoke(channel, ...args) {
            calls.push([channel, ...args]);
            return main[channel] ? main[channel](...args) : {ok: true};
        },
        send: (channel, ...args) => calls.push([channel, ...args]),
        on(channel, listener) {
            (listeners[channel] ??= []).push(listener);
            return () => {};
        },
    };
    const context2d = new Proxy({}, {
        get: (target, prop) => target[prop] ?? (() => ({addColorStop() {}})),
    });
    const document = {
        hidden: false,
        addEventListener() {},
        createElement: () => ({getContext: () => context2d, toDataURL: () => 'data:,PREVIEW'}),
    };
    class Image {
        set src(value) {
            queueMicrotask(() => this.onerror());
        }
    }
    const module = {exports: {}};
    const quiet = {...console, debug() {}, log() {}};
    new Function('require', 'module', 'exports', 'window', 'document', 'Image', 'console', 'setInterval', 'clearInterval', bundle())(
        require, module, module.exports, {dbd}, document, Image, quiet, () => 1, () => {});
    return {
        ...module.exports,
        calls,
        of: (channel) => calls.filter(call => call[0] === channel),
        emit: (channel, ...args) => Promise.all((listeners[channel] || []).map(listener => listener(...args))),
        values,
    };
}

module.exports = {loadServices};
