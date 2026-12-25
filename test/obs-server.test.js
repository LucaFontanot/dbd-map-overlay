const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const os = require('os');
const ObsServer = require('../src/core/obs-server');

const PORT = 47999;

function get(pathname, headers = {}) {
    return new Promise((resolve, reject) => {
        const req = http.get({host: '127.0.0.1', port: PORT, path: pathname, headers}, (res) => {
            res.resume();
            resolve(res.statusCode);
        });
        req.on('error', reject);
    });
}

test('ObsServer request handling', async (t) => {
    const server = new ObsServer(PORT);
    server.start();
    await new Promise((r) => server.server.once('listening', r));
    t.after(() => server.stop());

    await t.test('rejects path traversal', async () => {
        assert.strictEqual(await get('/..%2f..%2fpackage.json'), 403);
    });
    await t.test('answers malformed escapes with 400 instead of throwing', async () => {
        assert.strictEqual(await get('/%'), 400);
    });
    await t.test('rejects foreign Host headers (DNS rebinding)', async () => {
        assert.strictEqual(await get('/', {Host: 'evil.example'}), 403);
    });
});

test('ObsServer publish keeps the last map for late clients', () => {
    const server = new ObsServer(PORT + 1);
    server.publish('map-change', new Uint8Array([1, 2, 3]), 250);
    assert.deepStrictEqual(server.last, {event: 'map-change', image: 'AQID', size: 250});
    server.publish('map-hide');
    assert.deepStrictEqual(server.last, {event: 'map-hide'});
    server.publish('unknown-event');
    assert.deepStrictEqual(server.last, {event: 'map-hide'});
});

// Below the range the system hands out to other programs
const SETTINGS_PORT = 14790;
const untilState = (server, state) => new Promise((resolve) => {
    server.onStatus = (s) => { if (s.state === state) resolve(s); };
});

test('ObsServer configure moves to the new port and cuts open connections', async (t) => {
    const server = new ObsServer();
    t.after(() => server.stop());
    let on = untilState(server, 'on');
    server.configure({enabled: true, port: SETTINGS_PORT, host: '0.0.0.0'});
    const first = await on;
    assert.strictEqual(first.urls[0], `http://127.0.0.1:${SETTINGS_PORT}/`);
    assert.strictEqual(first.urls.length, 1 + first.addresses.length);

    const cut = new Promise((resolve, reject) => {
        http.get({host: '127.0.0.1', port: SETTINGS_PORT, path: '/events'}, (res) => {
            res.on('data', () => {}).on('error', () => {}).on('close', resolve);
            // Same port, other address: the old listener must be gone already
            on = untilState(server, 'on');
            server.configure({enabled: true, port: SETTINGS_PORT, host: '127.0.0.1'});
        }).on('error', reject);
    });
    await cut;
    assert.deepStrictEqual((await on).urls, [`http://127.0.0.1:${SETTINGS_PORT}/`]);

    server.configure({enabled: false, port: SETTINGS_PORT, host: '127.0.0.1'});
    assert.strictEqual(server.status().state, 'off');
    await assert.rejects(new Promise((resolve, reject) => {
        // agent: false, or the client reuses a connection the server just cut
        http.get({host: '127.0.0.1', port: SETTINGS_PORT, agent: false}, resolve).on('error', reject);
    }), {code: 'ECONNREFUSED'});
});

test('ObsServer reports a busy port and recovers', async (t) => {
    const busy = new ObsServer(SETTINGS_PORT + 1);
    const server = new ObsServer();
    t.after(() => { busy.stop(); server.stop(); });
    const ready = untilState(busy, 'on');
    busy.start();
    await ready;
    const failed = untilState(server, 'error');
    server.configure({enabled: true, port: SETTINGS_PORT + 1, host: '127.0.0.1'});
    assert.match((await failed).message, /already used/);
    busy.stop();
    const on = untilState(server, 'on');
    server.configure({enabled: true, port: SETTINGS_PORT + 1, host: '127.0.0.1'});
    await on;
});

test('networkAddresses leaves out loopback and container bridges', (t) => {
    const v4 = (address, internal = false) => [{family: 'IPv4', address, internal}, {family: 'IPv6', address: 'fe80::1', internal}];
    t.mock.method(os, 'networkInterfaces', () => ({
        lo: v4('127.0.0.1', true),
        enp5s0: v4('192.168.1.5'),
        docker0: v4('172.17.0.1'),
        'br-b8b33892664a': v4('172.18.0.1'),
        'vEthernet (LAN)': v4('192.168.1.6'),
    }));
    assert.deepStrictEqual(new ObsServer().status().addresses.map((a) => a.address), ['192.168.1.5', '192.168.1.6']);
});

test('ObsServer falls back to the defaults for a hand-edited port or address', () => {
    const server = new ObsServer();
    server.configure({enabled: false, port: 'abc', host: 'evil.example'});
    assert.deepStrictEqual([server.port, server.host], [4747, '127.0.0.1']);
});
