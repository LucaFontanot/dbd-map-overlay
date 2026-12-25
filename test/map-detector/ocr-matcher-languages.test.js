const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { OcrMatcher } = require('../../src/core/map-detector/ocr-matcher');
const { FALLBACK_REALMS } = require('../../src/core/map-detector/fallback-realms');

const I18N = path.join(__dirname, '..', '..', 'src', 'i18n');
const languages = Object.fromEntries(fs.readdirSync(I18N).map(file => {
    const names = JSON.parse(fs.readFileSync(path.join(I18N, file), 'utf8'));
    delete names.BUTTON_Continue;
    return [path.basename(file, '.json'), names];
}));

const reverseI18n = new Map();
for (const names of Object.values(languages)) {
    for (const [key, value] of Object.entries(names)) {
        reverseI18n.set(value.toLowerCase().trim(), key);
        reverseI18n.set(key.toLowerCase().trim(), key);
    }
}
const matcher = new OcrMatcher({ reverseI18n, normalizedI18n: new Map(), realmKeys: FALLBACK_REALMS });
const isRealm = key => FALLBACK_REALMS.has(key.toLowerCase());
const mapsOf = names => Object.entries(names).filter(([key]) => !isRealm(key));

test('every map name of every language resolves to its map, printed in capitals like the game does', () => {
    for (const [language, names] of Object.entries(languages)) {
        for (const [key, value] of mapsOf(names)) {
            assert.equal(matcher.matchLines([value.toUpperCase()])?.map, key, `${language}: ${value}`);
        }
    }
});

test('one unreadable letter never turns a title into another map, and rarely loses it', () => {
    for (const [language, names] of Object.entries(languages)) {
        let total = 0, missed = 0;
        const all = new Set(mapsOf(names).map(([, value]) => value.toLowerCase()));
        for (const [key, value] of mapsOf(names)) {
            const letters = [...value];
            for (let i = 0; i < letters.length; i++) {
                if (letters[i] === ' ') continue;
                const damaged = [...letters.slice(0, i), ...letters.slice(i + 1)].join('');
                if (all.has(damaged.toLowerCase())) continue; // "Ala oeste" minus one letter IS "Ala este"
                const found = matcher.matchLines([damaged])?.map;
                total++;
                if (!found) missed++;
                else assert.equal(found, key, `${language}: "${value}" without letter ${i}`);
            }
        }
        // Three-ideograph names have little redundancy to recover from, and a Korean
        // syllable is up to three letters.
        const limit = language.startsWith('zh') ? 0.3 : (language === 'ko' ? 0.12 : 0.05);
        assert.ok(missed / total <= limit, `${language}: ${missed}/${total} missed`);
    }
});

test('real misreads of the shipped OCR models', () => {
    const cases = [
        ['CTOНУЩИЙCКЛА', 'Groaning Storehouse'],                 // Latin C, T, O inside Cyrillic
        ['РАЗРУШЕННЫИ ХЛЕВ', 'Fractured Cowshed'],               // И for Й
        ['デイスターブド・ウオード', 'Disturbed Ward'],             // small kana read as full size
        ['ROZTRŽASKANY PLAC', 'The Shattered Square'],
        ['KAPLICA OICA CAMPBELLA', "Father Campbell's Chapel"],
    ];
    for (const [line, key] of cases) assert.equal(matcher.matchLines([line])?.map, key, line);
});

test('half of the two police station wings is ambiguous, both lines are not', () => {
    assert.equal(matcher.matchLines(['RACCOON CITY POLICE STATION']), null);
    assert.equal(matcher.matchLines(['RACCOON CITY POLICE STATION', 'WEST WING', 'RACCOON CITY'])?.map, 'Raccoon City Police Station West Wing');
});

test('loading tips and HUD text do not resolve to a map', () => {
    for (const line of [
        'The number beside the generator icon shows how many more generators the Survivors',
        'When destroyed, Turrets take time to respawn at a Control Station.',
        'DISTRACTION', 'ASSIST', 'BOLD', 'MATCH DETAILS', 'CONTINUE', 'The', 'of', 'A',
    ]) assert.equal(matcher.matchLines([line]), null, line);
});
