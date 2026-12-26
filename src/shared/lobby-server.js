'use strict';

/**
 * Address of the lobby server. Pure (no electron/node imports): main validates
 * the setting with it and the Lobby page shows errors with the same rules.
 */
const DEFAULT_LOBBY_SERVER = 'https://dbdmap.lucaservers.com';

/** This PC or a private network: the only places plain http is accepted. */
function isLocalHost(host) {
    if (host === 'localhost' || host === '[::1]') return true;
    const ip = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
    if (!ip) return false;
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/**
 * @param {string} value what the user typed; '' means the default server
 * @returns {string|null} address without a trailing slash ('' for the default
 *   server), or null when it cannot be used
 */
function normalizeLobbyServer(value) {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    if (text === '') return '';
    let url;
    try {
        url = new URL(text);
    } catch {
        return null;
    }
    if (url.username || url.password || url.search || url.hash) return null;
    // The lobby token travels with every request
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalHost(url.hostname))) return null;
    const address = (url.origin + url.pathname).replace(/\/+$/, '');
    if (address.length > 200) return null;
    return address === DEFAULT_LOBBY_SERVER ? '' : address;
}

module.exports = {DEFAULT_LOBBY_SERVER, normalizeLobbyServer};
