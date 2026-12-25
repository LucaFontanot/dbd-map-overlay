// Shared lobby: one player picks a map, everyone in the lobby sees it.
// Main holds the user token and talks to the server (src/core/api.js).
import {reactive} from 'vue';
import {dbd} from './bridge';
import {debugLog} from './logger';
import {settings} from './settings';
import {catalog} from './catalog';
import {player} from './player';

// Lobby state is polled only while joined
const POLL_INTERVAL_MS = 15000;

/** Server-provided rotation → integer 0-359, or null when not a finite number. */
export function normalizeRotation(value) {
    const num = typeof value === 'string' ? Number(value) : value;
    if (typeof num !== 'number' || !Number.isFinite(num)) return null;
    return ((Math.round(num) % 360) + 360) % 360;
}

const state = reactive({
    joined: false,
    id: 0,
    code: '',
    creator: false,
    // Creator closed the lobby to new players
    closed: false,
    busy: false,
});

// Last values applied from (or sent to) the server, so a poll only acts on
// changes. map is null while the lobby shows a custom image; ownCustom: we
// uploaded that image, its server-side hash comes with the next poll.
const freshRemote = () => ({map: '', mapBase64Hash: '', ownCustom: false, rotation: 0});
const remote = freshRemote();
let pollTimer = null;
// Bumped by every local pick and by enter/leave: a poll started before is stale
let changeSeq = 0;
// Uploads in flight: a poll meanwhile may still return the state before them
let pushing = 0;

function stopPolling() {
    if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
    }
}

function startPolling() {
    stopPolling();
    pollTimer = setInterval(() => lobby.checkUpdate(), POLL_INTERVAL_MS);
}

async function busy(task) {
    state.busy = true;
    try {
        return await task();
    } catch (e) {
        debugLog('lobby::error', e.message);
        return null;
    } finally {
        state.busy = false;
    }
}

function reset() {
    changeSeq++;
    stopPolling();
    Object.assign(remote, freshRemote());
    Object.assign(state, {joined: false, id: 0, code: '', creator: false, closed: false});
}

function enter(response, creator) {
    reset();
    state.id = response.id;
    state.code = String(response.code);
    state.joined = true;
    state.creator = creator;
    startPolling();
    return lobby.checkUpdate();
}

/**
 * Shows the lobby's map if it changed since the last poll.
 * @param {() => boolean} stale the poll was overtaken by a local change
 * @returns {Promise<boolean>} true when a map was sent to the overlay
 */
async function applyMap(data, stale) {
    if (data.type === 'standard') {
        if (remote.map === data.map) return false;
        // Marked before any await: overlapping polls (timer + hotkey)
        // must not apply the same change twice or out of order
        remote.map = data.map;
        remote.ownCustom = false;
        await catalog.whenLoaded();
        if (stale() || remote.map !== data.map) return false;
        // Only maps we have downloaded are shown ("" hides the
        // overlay); never pass an arbitrary server path on.
        const localPath = data.map === '' ? '' : catalog.resolveLocalMapPath(data.map);
        if (localPath === null) {
            debugLog('lobby::checkUpdate::unknown-map', String(data.map).slice(0, 200));
            return false;
        }
        remote.mapBase64Hash = '';
        await player.sendMap(localPath, 'standard', false);
        return true;
    }
    if (data.type === 'custom') {
        if (remote.ownCustom) {
            // Our own upload coming back: already on the overlay
            remote.ownCustom = false;
            remote.mapBase64Hash = data.map64hash;
            return false;
        }
        if (remote.mapBase64Hash === data.map64hash) return false;
        const previousHash = remote.mapBase64Hash;
        remote.mapBase64Hash = data.map64hash;
        remote.map = null;
        const image = await dbd.invoke('lobby-custom-image', state.id);
        if (stale() || remote.mapBase64Hash !== data.map64hash) return false;
        if (!image || !image.ok || typeof image.map !== 'string' || image.map === '') {
            // Retry on the next poll
            remote.mapBase64Hash = previousHash;
            return false;
        }
        await player.sendMap(image.map, 'base64', false);
        return true;
    }
    return false;
}

export const lobby = {
    state,

    /** @returns {Promise<boolean>} */
    create() {
        return busy(async () => {
            const response = await dbd.invoke('lobby-create');
            if (!response || !response.ok) return false;
            await enter(response, true);
            return true;
        });
    },

    /** @returns {Promise<boolean>} */
    join(code) {
        return busy(async () => {
            const response = await dbd.invoke('lobby-join', code);
            if (!response || !response.ok) return false;
            await enter(response, false);
            return true;
        });
    },

    /** Creator only: open (true) or close (false) the lobby to new players. */
    setOpen(open) {
        if (!state.joined || !state.creator) return Promise.resolve(false);
        return busy(async () => {
            const response = await dbd.invoke('lobby-set-status', state.id, open);
            if (!response || !response.ok) return false;
            state.closed = !open;
            return true;
        });
    },

    leave() {
        if (!state.joined) return Promise.resolve(false);
        return busy(async () => {
            const id = state.id;
            // Locally first: a server error must not keep the user in the lobby
            reset();
            const response = await dbd.invoke('lobby-leave', id);
            if (!response || !response.ok) debugLog('lobby::leave::error', 'Server did not confirm');
            return true;
        });
    },

    /** @param {string|(() => Promise<string>)} map function: reads the image to upload */
    async setMap(map, type) {
        if (!state.joined) return;
        const seq = ++changeSeq;
        const id = state.id;
        let sent = false;
        pushing++;
        try {
            const payload = typeof map === 'function' ? await map() : map;
            // A newer pick (or leaving) overtook the file read
            if (seq !== changeSeq) return;
            const rotation = parseInt(settings.get('rotation'), 10) || 0;
            const response = await dbd.invoke('lobby-set-map', id, payload, type, rotation);
            sent = !!response && response.ok !== false && seq === changeSeq;
            // Keep the remote state in step with what we sent
            if (sent) {
                const custom = type === 'custom';
                Object.assign(remote, {map: custom ? null : payload, mapBase64Hash: '', ownCustom: custom, rotation});
            }
        } catch (e) {
            debugLog('lobby::setMap::error', e.message);
        } finally {
            pushing--;
        }
        // Learn our image's hash now, before a teammate can replace it
        if (sent && type === 'custom') await this.checkUpdate();
    },

    async checkUpdate() {
        if (!state.joined || pushing > 0) return;
        const seq = changeSeq;
        const stale = () => seq !== changeSeq;
        try {
            const data = await dbd.invoke('lobby-get', state.id);
            if (stale()) return;
            if (!data || !data.ok) {
                debugLog('lobby::checkUpdate::error', 'Failed to fetch lobby data');
                return;
            }
            let rotated = false;
            if (data.rotation !== undefined && data.rotation !== null) {
                const rotation = normalizeRotation(data.rotation);
                if (rotation === null) {
                    debugLog('lobby::checkUpdate::invalid-rotation', String(data.rotation).slice(0, 50));
                } else if (rotation !== remote.rotation) {
                    remote.rotation = rotation;
                    await settings.set('rotation', rotation);
                    rotated = true;
                }
            }
            const shown = !stale() && await applyMap(data, stale);
            // Same map, new angle
            if (rotated && !shown) await player.refresh();
        } catch (e) {
            debugLog('lobby::checkUpdate::error', e.message);
        }
    },

    listen() {
        // System hotkey (Ctrl+P by default): poll now
        dbd.on('check-lobby-update', () => this.checkUpdate());
    },
};
