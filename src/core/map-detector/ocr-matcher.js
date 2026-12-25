'use strict';

// Edit distance and name folding are defined once in map-match.js (the single
// source of map-name matching helpers) and reused here for fuzzy OCR-line
// matching.
const { levenshtein, foldName } = require('../map-match');

// Letters the OCR swaps freely between the two alphabets ("CTOНУЩИЙ" with a
// Latin C, T, O). Folded to Cyrillic whenever a line holds any Cyrillic letter.
const LATIN_LOOKALIKES = { a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у' };

/** Comparison form of a name: folded, without spaces (the OCR loses and invents them). */
function compactName(text) {
    const compact = foldName(text).replace(/ /g, '');
    if (!/\p{Script=Cyrillic}/u.test(compact)) return compact;
    return compact.replace(/[a-z]/g, c => LATIN_LOOKALIKES[c] || c);
}

/** Shortest compact form that can name a map: two ideographs say as much as a word. */
const isIdeographic = text => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);

/** Edits tolerated against a name of this length. */
function allowedEdits(name) {
    const n = name.length;
    if (isIdeographic(name)) return n < 3 ? 0 : Math.max(1, Math.floor(n * 0.25));
    if (n < 4) return 0;
    if (n < 6) return 1;
    return Math.max(2, Math.floor(n * 0.2));
}

class OcrMatcher {
    /**
     * @param {{reverseI18n: Map<string,string>, normalizedI18n: Map<string,string>, realmKeys: Set<string>}} deps
     *   both maps go from a localised or English name to its English key
     */
    constructor({ reverseI18n, normalizedI18n, realmKeys }) {
        this.reverseI18n = reverseI18n;
        this.normalizedI18n = normalizedI18n;
        this.realmKeys = realmKeys;
        this._names = null;
        this._namesSize = -1;
    }

    /** @returns {'map'|'realm'} realmKeys is the source of truth for what counts as a realm. */
    _classify(englishKey) {
        return this.realmKeys.has(englishKey.toLowerCase()) ? 'realm' : 'map';
    }

    /** Compact name → English key; rebuilt when a catalog sync adds names. */
    _vocabulary() {
        const size = this.reverseI18n.size + this.normalizedI18n.size + this.realmKeys.size;
        if (this._names && this._namesSize === size) return this._names;
        this._names = new Map();
        const add = (name, key) => {
            const compact = compactName(name);
            if (compact.length >= 2 && !this._names.has(compact)) this._names.set(compact, key);
        };
        for (const [name, key] of this.reverseI18n) add(name, key);
        for (const [name, key] of this.normalizedI18n) add(name, key);
        for (const realm of this.realmKeys) add(realm, realm);
        this._namesSize = size;
        return this._names;
    }

    /**
     * Closest known name for one line of text.
     * @returns {{key: string, type: 'map'|'realm', score: number}|null} score 0 = exact, null
     *   when nothing is close enough or two names fit equally well
     */
    _tryMatch(text) {
        const line = compactName(text);
        if (line.length < 2) return null;
        const names = this._vocabulary();
        const result = (key, score) => ({ key, type: this._classify(key), score });

        const exact = names.get(line);
        if (exact) return result(exact, 0);

        let best = null, bestScore = Infinity, runnerUp = Infinity;
        const minPart = isIdeographic(line) ? 3 : 5;
        for (const [name, key] of names) {
            let score = Infinity;
            const limit = allowedEdits(name);
            if (limit && Math.abs(name.length - line.length) <= limit) {
                const distance = levenshtein(line, name);
                // Edits, not a ratio: "ala oste" is one letter away from both wings, so it is a tie.
                if (distance <= limit) score = distance / 20;
            }
            if (score === Infinity && line.length >= minPart && name.includes(line)) {
                // Part of the title was lost ("APRESCHOOL"): accepted when only one name fits.
                score = 0.4;
            } else if (score === Infinity && name.length >= minPart && line.includes(name) && name.length / line.length >= 0.6) {
                // Scenery read as extra characters around the title.
                score = 0.3;
            }
            if (score < bestScore) {
                if (key !== best) runnerUp = bestScore;
                best = key;
                bestScore = score;
            } else if (key !== best && score < runnerUp) {
                runnerUp = score;
            }
        }
        // The two police station wings differ by one word: a damaged read that is about
        // as close to both must wait for a better frame.
        if (!best || runnerUp <= bestScore * 1.5) return null;
        return result(best, bestScore);
    }

    /**
     * Scans OCR lines for a MAP name, using any REALM name seen along the way only to
     * fill in the `realm` field -- never as the reported result, since the title
     * always shows a specific map, and a realm alone is not enough to pick
     * one of the (possibly several) maps within it.
     * @param {string[]} lines
     * @returns {{realm: string|null, map: string}|null}
     */
    matchLines(lines) {
        let realm = null;
        let map = null;
        const consider = (text) => {
            const found = this._tryMatch(text);
            if (!found) return;
            if (found.type === 'map' && (!map || found.score < map.score)) map = found;
            if (found.type === 'realm' && (!realm || found.score < realm.score)) realm = found;
        };

        for (const line of lines) consider(line);
        // Long names wrap onto a second line at high HUD scales, and the OCR can
        // split one line into several boxes.
        if (!map || map.score > 0) {
            for (let i = 0; i < lines.length - 1; i++) {
                for (let len = 2; len <= Math.min(3, lines.length - i); len++) {
                    consider(lines.slice(i, i + len).join(' '));
                }
            }
        }
        return map ? { realm: realm ? realm.key : null, map: map.key } : null;
    }
}

module.exports = { OcrMatcher, compactName };
