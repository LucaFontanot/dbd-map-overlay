'use strict';

/**
 * Minimal X11 client: finds a window and reads its pixels over the X socket.
 *
 * node-screenshots lists windows through _NET_CLIENT_LIST_STACKING, a property
 * only an EWMH window manager sets. Wayland compositors that run XWayland
 * without one (niri with xwayland-satellite, gamescope, ...) make it throw
 * "_NET_CLIENT_LIST_STACKING not supported" on every call, so detection never
 * worked there. The core protocol needs no window manager: walk the window
 * tree, match by class/title, GetImage. Five requests, no dependency.
 */

const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OP = { GetGeometry: 14, QueryTree: 15, InternAtom: 16, GetProperty: 20, GetImage: 73 };
const Z_PIXMAP = 2;
const REQUEST_TIMEOUT_MS = 5000;
const MAX_TREE_DEPTH = 4;

const pad4 = n => (n + 3) & ~3;

/** @returns {{host: string|null, number: number}|null} */
function parseDisplay(display) {
    const match = /^(.*):(\d+)(?:\.\d+)?$/.exec(display || '');
    if (!match) return null;
    const host = match[1] && match[1] !== 'unix' ? match[1] : null;
    return { host, number: Number(match[2]) };
}

/** MIT-MAGIC-COOKIE-1 for a display out of the .Xauthority file, or null. */
function readCookie(displayNumber, file = process.env.XAUTHORITY || path.join(os.homedir(), '.Xauthority')) {
    let bytes;
    try { bytes = fs.readFileSync(file); } catch { return null; }
    let offset = 0;
    let anyDisplay = null;
    const field = () => {
        const length = bytes.readUInt16BE(offset);
        const value = bytes.subarray(offset + 2, offset + 2 + length);
        offset += 2 + length;
        return value;
    };
    try {
        while (offset < bytes.length) {
            offset += 2; // address family
            field();     // address
            const number = field().toString('latin1');
            const name = field().toString('latin1');
            const data = field();
            if (name !== 'MIT-MAGIC-COOKIE-1') continue;
            if (number === String(displayNumber)) return data;
            if (number === '') anyDisplay = data;
        }
    } catch { /* truncated file: use what was read */ }
    return anyDisplay;
}

class X11Client {
    constructor(socket) {
        this._socket = socket;
        this._chunks = [];
        this._buffered = 0;
        this._wanted = 0;
        this._sequence = 0;
        /** Outstanding requests in order: X answers strictly in sequence. */
        this._pending = [];
        this._atoms = new Map();
        this.closed = false;
        socket.on('data', chunk => this._onData(chunk));
        socket.on('error', err => this._fail(err));
        socket.on('close', () => this._fail(new Error('X11 connection closed')));
    }

    static async connect(display = process.env.DISPLAY) {
        const target = parseDisplay(display);
        if (!target) throw new Error(`invalid DISPLAY "${display || ''}"`);
        const socket = target.host
            ? net.connect(6000 + target.number, target.host)
            : net.connect(`/tmp/.X11-unix/X${target.number}`);
        const client = new X11Client(socket);
        try {
            await client._handshake(readCookie(target.number));
        } catch (err) {
            client.close();
            throw err;
        }
        socket.unref();
        return client;
    }

    _handshake(cookie) {
        const name = cookie ? Buffer.from('MIT-MAGIC-COOKIE-1') : Buffer.alloc(0);
        const data = cookie || Buffer.alloc(0);
        const request = Buffer.alloc(12 + pad4(name.length) + pad4(data.length));
        request[0] = 0x6c; // little endian
        request.writeUInt16LE(11, 2);
        request.writeUInt16LE(name.length, 6);
        request.writeUInt16LE(data.length, 8);
        name.copy(request, 12);
        data.copy(request, 12 + pad4(name.length));
        const reply = this._expect(true);
        this._socket.write(request);
        return reply.then(setup => {
            const vendorLength = setup.readUInt16LE(24);
            const formats = setup[29];
            const pixelFormats = 40 + pad4(vendorLength);
            this.lsbFirst = setup[30] === 0;
            this.bitsPerPixel = new Map();
            for (let i = 0; i < formats; i++) {
                this.bitsPerPixel.set(setup[pixelFormats + i * 8], setup[pixelFormats + i * 8 + 1]);
            }
            this.root = setup.readUInt32LE(pixelFormats + formats * 8);
        });
    }

    _expect(setup = false) {
        return new Promise((resolve, reject) => {
            const entry = { setup, resolve, reject, sequence: setup ? 0 : ++this._sequence & 0xffff };
            entry.timer = setTimeout(() => this._fail(new Error('X11 request timed out')), REQUEST_TIMEOUT_MS);
            this._pending.push(entry);
        });
    }

    _request(buffer) {
        if (this.closed) return Promise.reject(new Error('X11 connection closed'));
        buffer.writeUInt16LE(buffer.length / 4, 2);
        const reply = this._expect();
        this._socket.write(buffer);
        return reply;
    }

    _onData(chunk) {
        this._chunks.push(chunk);
        this._buffered += chunk.length;
        // Images arrive in many chunks: join them only once the whole reply is here.
        while (this._buffered >= Math.max(8, this._wanted)) {
            const all = this._chunks.length === 1 ? this._chunks[0] : Buffer.concat(this._chunks, this._buffered);
            this._chunks = [all];
            const setup = this._pending[0] && this._pending[0].setup;
            let size = 32;
            if (setup) size = 8 + all.readUInt16LE(6) * 4;
            else if (all[0] === 1) size = 32 + all.readUInt32LE(4) * 4;
            this._wanted = Math.max(size, 32);
            if (setup) this._wanted = size;
            if (all.length < this._wanted) return;
            this._wanted = 0;
            const message = all.subarray(0, size);
            this._buffered -= size;
            this._chunks = this._buffered ? [all.subarray(size)] : [];
            this._onMessage(message, setup);
        }
    }

    _onMessage(message, setup) {
        const kind = message[0];
        if (!setup && kind !== 0 && kind !== 1) return; // an event nobody asked for
        if (!setup && this._pending[0] && message.readUInt16LE(2) !== this._pending[0].sequence) return;
        const entry = this._pending.shift();
        if (!entry) return;
        clearTimeout(entry.timer);
        if (kind === 1) entry.resolve(message);
        else if (setup) entry.reject(new Error(`X11 connection refused: ${message.toString('latin1', 8, 8 + message[1]).trim()}`));
        else entry.reject(new Error(`X11 error ${message[1]} on request ${message[10]}`));
    }

    _fail(err) {
        if (this.closed) return;
        this.closed = true;
        this._socket.destroy();
        for (const entry of this._pending.splice(0)) {
            clearTimeout(entry.timer);
            entry.reject(err);
        }
    }

    close() { this._fail(new Error('X11 connection closed')); }

    async _atom(name) {
        if (this._atoms.has(name)) return this._atoms.get(name);
        const request = Buffer.alloc(8 + pad4(name.length));
        request[0] = OP.InternAtom;
        request.writeUInt16LE(name.length, 4);
        request.write(name, 8, 'latin1');
        const atom = (await this._request(request)).readUInt32LE(8);
        this._atoms.set(name, atom);
        return atom;
    }

    async _property(window, name) {
        const atom = await this._atom(name);
        const request = Buffer.alloc(24);
        request[0] = OP.GetProperty;
        request.writeUInt32LE(window, 4);
        request.writeUInt32LE(atom, 8);
        request.writeUInt32LE(256, 20); // length in 32-bit units
        const reply = await this._request(request);
        const bytes = reply.readUInt32LE(16) * (reply[1] / 8);
        return reply.toString('utf8', 32, 32 + bytes);
    }

    _simple(opcode, window) {
        const request = Buffer.alloc(8);
        request[0] = opcode;
        request.writeUInt32LE(window, 4);
        return this._request(request);
    }

    async children(window) {
        const reply = await this._simple(OP.QueryTree, window);
        return Array.from({ length: reply.readUInt16LE(16) }, (_, i) => reply.readUInt32LE(32 + i * 4));
    }

    async geometry(window) {
        const reply = await this._simple(OP.GetGeometry, window);
        return { depth: reply[1], width: reply.readUInt16LE(16), height: reply.readUInt16LE(18) };
    }

    /**
     * Every window carrying a title or a class, down to MAX_TREE_DEPTH (reparenting
     * window managers nest the client window inside their frames).
     * @returns {Promise<Array<{id: number, title: string, appName: string, width: number, height: number}>>}
     */
    async windows() {
        const found = [];
        let level = await this.children(this.root);
        for (let depth = 0; depth < MAX_TREE_DEPTH && level.length; depth++) {
            const next = await Promise.all(level.map(async (id) => {
                try {
                    const [netName, name, wmClass, geometry, children] = await Promise.all([
                        this._property(id, '_NET_WM_NAME'), this._property(id, 'WM_NAME'),
                        this._property(id, 'WM_CLASS'), this.geometry(id), this.children(id),
                    ]);
                    const appName = wmClass.split('\0').filter(Boolean).pop() || '';
                    if (netName || name || appName) {
                        found.push({ id, title: netName || name, appName, width: geometry.width, height: geometry.height });
                    }
                    return children;
                } catch (err) {
                    if (this.closed) throw err;
                    return []; // destroyed while we were asking
                }
            }));
            level = next.flat();
        }
        return found;
    }

    /** @returns {Promise<{data: Buffer, width: number, height: number, channels: 4}>} RGBA pixels */
    async capture(window) {
        const { width, height, depth } = await this.geometry(window);
        if (this.bitsPerPixel.get(depth) !== 32) throw new Error(`unsupported X11 pixel format (depth ${depth})`);
        const request = Buffer.alloc(20);
        request[0] = OP.GetImage;
        request[1] = Z_PIXMAP;
        request.writeUInt32LE(window, 4);
        request.writeUInt16LE(width, 12);
        request.writeUInt16LE(height, 14);
        request.writeUInt32LE(0xffffffff, 16);
        const reply = await this._request(request);
        const data = reply.subarray(32, 32 + width * height * 4);
        const [r, g, b] = this.lsbFirst ? [2, 1, 0] : [1, 2, 3];
        for (let p = 0; p < data.length; p += 4) {
            const red = data[p + r], green = data[p + g], blue = data[p + b];
            data[p] = red;
            data[p + 1] = green;
            data[p + 2] = blue;
            data[p + 3] = 255;
        }
        return { data, width, height, channels: 4 };
    }
}

module.exports = { X11Client, parseDisplay, readCookie };
