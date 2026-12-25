const {test} = require('node:test');
const assert = require('node:assert/strict');
const {loadServices} = require('./load-services');

const {keyEventToDisplay, displayToAccelerator} = loadServices();

const cases = [
    // Unchanged: hotkeys saved by earlier versions
    [{key: 'k', code: 'KeyK', shiftKey: true}, 'CommandOrControl+Shift+K'],
    [{key: '5', code: 'Digit5'}, 'CommandOrControl+5'],
    [{key: 'F8', code: 'F8'}, 'CommandOrControl+F8'],
    [{key: 'a', code: 'KeyQ'}, 'CommandOrControl+A'], // AZERTY
    // Electron spells these differently
    [{key: 'ArrowUp', code: 'ArrowUp'}, 'CommandOrControl+Up'],
    [{key: 'ArrowLeft', code: 'ArrowLeft'}, 'CommandOrControl+Left'],
    [{key: ' ', code: 'Space'}, 'CommandOrControl+Space'],
    [{key: '+', code: 'BracketRight'}, 'CommandOrControl+Plus'],
    [{key: '5', code: 'Numpad5'}, 'CommandOrControl+num5'],
    [{key: '+', code: 'NumpadAdd'}, 'CommandOrControl+numadd'],
    [{key: '-', code: 'NumpadSubtract'}, 'CommandOrControl+numsub'],
    [{key: '*', code: 'NumpadMultiply'}, 'CommandOrControl+nummult'],
    [{key: '/', code: 'NumpadDivide'}, 'CommandOrControl+numdiv'],
    [{key: ',', code: 'NumpadDecimal'}, 'CommandOrControl+numdec'],
    [{key: 'Enter', code: 'NumpadEnter'}, 'CommandOrControl+Enter'],
    [{key: 'ArrowUp', code: 'Numpad8'}, 'CommandOrControl+Up'],
    [{key: 'ф', code: 'KeyA'}, 'CommandOrControl+A'],
    [{key: 'é', code: 'Digit2'}, 'CommandOrControl+2'],
];

for (const [event, accelerator] of cases) {
    test(`${event.key} (${event.code}) is captured as ${accelerator}`, () => {
        assert.equal(displayToAccelerator(keyEventToDisplay({ctrlKey: true, ...event})), accelerator);
    });
}
