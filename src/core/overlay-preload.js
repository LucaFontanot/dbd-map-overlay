// Preload for the overlay and OBS windows: they only ever receive the map.
const {contextBridge, ipcRenderer} = require('electron');

contextBridge.exposeInMainWorld('overlay', {
    onMapChange(listener) {
        ipcRenderer.on('map-change', (event, ...args) => listener(...args));
    },
    onMapHide(listener) {
        ipcRenderer.on('map-hide', () => listener());
    },
    // Linux: main moves the window, see overlay-window.js. Elsewhere the page
    // uses -webkit-app-region.
    manualDrag: process.platform === 'linux',
    /** @param {'start'|'move'|'end'} phase */
    drag(phase) {
        ipcRenderer.send('overlay-drag', phase);
    },
});
