const http = require('http');
const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');
const {RENDERER_DIR} = require('./renderer-pages');

const DEFAULT_PORT = 4747;
const DEFAULT_HOST = '127.0.0.1'; // loopback only, unless the user picks another address
const ANY_HOST = '0.0.0.0';

const isValidPort = (v) => Number.isInteger(v) && v >= 1024 && v <= 65535;
const isValidHost = (v) => typeof v === 'string' && net.isIPv4(v);

// Docker/libvirt bridges: no other PC can use them, and there can be a dozen
const VIRTUAL_BRIDGE = /^(docker\d+|br-[0-9a-f]{12}|virbr\d+)$/;

/** IPv4 addresses other devices can reach this PC on: [{address, name}] */
function networkAddresses() {
    return Object.entries(os.networkInterfaces())
        .filter(([name]) => !VIRTUAL_BRIDGE.test(name))
        .flatMap(([name, list]) => (list || [])
        .filter((a) => a.family === 'IPv4' && !a.internal)
        .map((a) => ({address: a.address, name})));
}

const MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
};

/**
 * Serves the OBS page over HTTP so it can be added to OBS as a Browser Source
 * (http://127.0.0.1:4747/ by default). Map updates come from the same `send()` calls the
 * OBS window gets and are pushed to every connected page over Server-Sent Events.
 */
class ObsServer {
    server = null;
    clients = new Set();
    last = null; // replayed to pages that connect after the map was sent

    /** @type {(status: object) => void} called whenever `status` may have changed */
    onStatus = null;
    state = 'off'; // 'off' | 'starting' | 'on' | 'error'
    message = '';

    constructor(port = DEFAULT_PORT, host = DEFAULT_HOST) {
        this.port = port;
        this.host = host;
    }

    /** Applies the settings. A hand-edited invalid port/host falls back to the default. */
    configure({enabled, port, host}) {
        this.stop();
        this.port = isValidPort(port) ? port : DEFAULT_PORT;
        this.host = isValidHost(host) ? host : DEFAULT_HOST;
        if (enabled) this.start();
    }

    setState(state, message = '') {
        this.state = state;
        this.message = message;
        if (this.onStatus) this.onStatus(this.status());
    }

    /** What Settings -> OBS shows. The first URL is the one for OBS on this PC. */
    status() {
        const addresses = networkAddresses();
        const hosts = this.host === ANY_HOST ? [DEFAULT_HOST, ...addresses.map((a) => a.address)] : [this.host];
        return {
            state: this.state,
            message: this.message,
            urls: hosts.map((host) => `http://${host}:${this.port}/`),
            addresses,
        };
    }

    start() {
        if (this.server) return;
        const server = http.createServer((req, res) => this.handle(req, res));
        this.server = server;
        this.setState('starting');
        server.on('error', (err) => {
            console.error(`ObsServer: cannot listen on ${this.host}:${this.port}:`, err.message);
            if (this.server !== server) return; // stopped or reconfigured meanwhile
            this.server = null;
            this.setState('error', this.describeError(err));
        });
        server.listen(this.port, this.host, () => {
            if (this.server !== server) return;
            console.log(`ObsServer: OBS Browser Source URL is ${this.status().urls[0]}`);
            this.setState('on');
        });
    }

    stop() {
        for (const res of this.clients) res.end();
        this.clients.clear();
        if (this.server) {
            this.server.close();
            // close() keeps open connections alive: a page on the network must
            // not stay connected after the user goes back to "this PC only"
            this.server.closeAllConnections();
        }
        this.server = null;
        this.setState('off');
    }

    describeError(err) {
        if (err.code === 'EADDRINUSE') return `Port ${this.port} is already used by another program.`;
        if (err.code === 'EADDRNOTAVAIL') return `This PC does not have the address ${this.host} right now.`;
        if (err.code === 'EACCES') return `The system does not allow using port ${this.port}.`;
        return err.message;
    }

    /** Same (event, ...data) shape ObsWindow.send receives. */
    publish(event, ...data) {
        let message;
        if (event === 'map-change') {
            const [bytes, size] = data;
            message = {event, image: bytes && bytes.length ? Buffer.from(bytes).toString('base64') : '', size};
        } else if (event === 'map-hide') {
            message = {event};
        } else {
            return;
        }
        this.last = message;
        this.write(message);
    }

    write(message) {
        const frame = `data: ${JSON.stringify(message)}\n\n`;
        for (const res of this.clients) res.write(frame);
    }

    handle(req, res) {
        if (req.method !== 'GET') {
            res.writeHead(405).end();
            return;
        }
        // DNS rebinding: a web page can point its own domain at this server and
        // read the stream. That always sends a domain name, so only answer to
        // "localhost" and plain addresses.
        const hostName = (req.headers.host || '').replace(/:\d+$/, '');
        if (hostName !== 'localhost' && !net.isIPv4(hostName)) {
            res.writeHead(403).end();
            return;
        }
        let pathname;
        try {
            pathname = decodeURIComponent(new URL(req.url, `http://${DEFAULT_HOST}`).pathname);
        } catch {
            // Malformed escapes ("/%") would otherwise throw inside the main process
            res.writeHead(400).end();
            return;
        }
        if (pathname.includes('\0')) {
            res.writeHead(400).end();
            return;
        }
        if (pathname === '/events') return this.events(req, res);

        const rel = pathname === '/' ? 'obs.html' : pathname.replace(/^\/+/, '');
        const file = path.resolve(RENDERER_DIR, rel);
        // No path traversal out of the build folder
        if (file !== RENDERER_DIR && !file.startsWith(RENDERER_DIR + path.sep)) {
            res.writeHead(403).end();
            return;
        }
        fs.readFile(file, (err, content) => {
            if (err) {
                res.writeHead(404).end('Not found (run "npm run build:renderer"?)');
                return;
            }
            res.writeHead(200, {
                'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
                'Cache-Control': 'no-store',
            });
            res.end(content);
        });
    }

    events(req, res) {
        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-store',
            Connection: 'keep-alive',
        });
        res.write('retry: 2000\n\n');
        this.clients.add(res);
        if (this.last) res.write(`data: ${JSON.stringify(this.last)}\n\n`);
        const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
        req.on('close', () => {
            clearInterval(keepAlive);
            this.clients.delete(res);
        });
    }
}

module.exports = ObsServer;
module.exports.DEFAULT_PORT = DEFAULT_PORT;
module.exports.DEFAULT_HOST = DEFAULT_HOST;
module.exports.isValidPort = isValidPort;
module.exports.isValidHost = isValidHost;
