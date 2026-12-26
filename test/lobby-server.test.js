const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const {EventEmitter} = require('events');

const id = require.resolve('electron');
require.cache[id] = {id, filename: id, loaded: true, exports: {ipcMain: {handle() {}}}};

const API = require('../src/core/api');
const {DEFAULT_LOBBY_SERVER, normalizeLobbyServer} = require('../src/shared/lobby-server');

class FakeSettings extends EventEmitter {
    values = {token: '', lobbyServer: ''};

    get(key) {
        return this.values[key];
    }

    set(key, value) {
        this.values[key] = value;
        this.emit('change', key, value, this.values);
    }
}

/** A lobby server that hands out `token` and records every request. */
async function startServer(t, token, onRegister = () => {}) {
    const requests = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', chunk => body += chunk);
        req.on('end', async () => {
            requests.push({path: req.url, body: body ? JSON.parse(body) : null});
            if (req.url === '/api/register') await onRegister();
            res.setHeader('content-type', 'application/json');
            res.end(JSON.stringify(req.url === '/api/register' ? {token, id: `id-${token}`} : {ok: true}));
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    return {url: `http://127.0.0.1:${server.address().port}`, requests};
}

test('normalizeLobbyServer accepts https anywhere and http only on the own network', () => {
    assert.equal(normalizeLobbyServer(''), '');
    assert.equal(normalizeLobbyServer(`${DEFAULT_LOBBY_SERVER}/`), '');
    assert.equal(normalizeLobbyServer(' https://Lobby.example.com/dbd/ '), 'https://lobby.example.com/dbd');
    for (const local of ['http://localhost:8080', 'http://127.0.0.1:8080', 'http://192.168.1.5', 'http://172.16.0.2']) {
        assert.equal(normalizeLobbyServer(local), local);
    }
    for (const bad of ['http://example.com', 'http://172.32.0.1', 'http://10.example.com', 'ftp://localhost',
        'https://user:pw@example.com', 'https://example.com?x=1', 'example.com', 'https://' + 'a'.repeat(200), null, 5]) {
        assert.equal(normalizeLobbyServer(bad), null, String(bad));
    }
    // The limit counts what is stored: main refuses a value that does not normalize to itself
    const stored = normalizeLobbyServer(`https://example.com/${'é'.repeat(20)}`);
    assert.equal(normalizeLobbyServer(stored), stored);
    assert.equal(normalizeLobbyServer(`https://example.com/${'é'.repeat(100)}`), null);
});

test('an empty setting uses the default server', () => {
    assert.equal(new API(new FakeSettings()).baseUrl, DEFAULT_LOBBY_SERVER);
});

test('changing the server registers again and never sends the old token to it', async (t) => {
    const a = await startServer(t, 'token-a');
    const b = await startServer(t, 'token-b');
    const settings = new FakeSettings();
    const api = new API(settings);
    settings.set('lobbyServer', a.url);
    await api.post('getLobbyData', {id: 1});
    settings.set('lobbyServer', b.url);
    assert.equal(settings.get('token'), '');
    await api.post('getLobbyData', {id: 1});
    assert.deepEqual(b.requests, [
        {path: '/api/register', body: null},
        {path: '/api/getLobbyData', body: {user: 'token-b', id: 1}},
    ]);
});

test('a registration still pending for the old server is ignored', async (t) => {
    let release;
    let arrived;
    const reached = new Promise(resolve => arrived = resolve);
    const a = await startServer(t, 'token-a', () => {
        arrived();
        return new Promise(resolve => release = resolve);
    });
    const b = await startServer(t, 'token-b');
    const settings = new FakeSettings();
    const api = new API(settings);
    settings.set('lobbyServer', a.url);
    const pending = api.post('getLobbyData', {id: 1});
    await reached;
    settings.set('lobbyServer', b.url);
    assert.equal(await api.ensureRegistered(), true);
    release();
    assert.equal(await pending, null);
    assert.equal(settings.get('token'), 'token-b');
    assert.deepEqual(a.requests.map(r => r.path), ['/api/register']);
});
