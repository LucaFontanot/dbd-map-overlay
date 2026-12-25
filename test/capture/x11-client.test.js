const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { X11Client, parseDisplay } = require('../../src/core/capture/x11-client');

test('parseDisplay reads the display number', () => {
    assert.ok(parseDisplay(':1'));
    assert.ok(parseDisplay(':0.0'));
    assert.notDeepEqual(parseDisplay(':1'), parseDisplay(':2'));
});

test('talks to a real X server that has no window manager', async (t) => {
    if (!fs.existsSync('/usr/bin/Xvfb')) return t.skip('Xvfb is not installed');
    // Let Xvfb pick a free display and tell us which one through fd 3.
    const server = spawn('/usr/bin/Xvfb', ['-displayfd', '3', '-screen', '0', '1280x720x24', '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'] });
    t.after(() => server.kill());
    const display = await new Promise((resolve, reject) => {
        server.stdio[3].once('data', d => resolve(`:${String(d).trim()}`));
        server.once('error', reject);
        server.once('exit', code => reject(new Error(`Xvfb exited with ${code}`)));
    });
    const client = await X11Client.connect(display);
    t.after(() => client.close());
    assert.deepEqual(await client.windows(), []);
    await assert.rejects(client.capture(0x7ffffff), 'a window that does not exist must reject, not hang');
    assert.deepEqual(await client.windows(), [], 'the connection survives an X error');
});
