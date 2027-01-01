// @ts-check
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { render } from './renderer.mjs';

// 宿主按会话重新导入入口模块，桌面窗口和这个模块则由所有会话共享。
let users = 0;
/** @type {ReturnType<typeof watch> | undefined} */
let active;

/** @param {Electron.App} app @param {typeof Electron.BrowserWindow} BrowserWindow @param {Record<string, number>} initial */
export function connect(app, BrowserWindow, initial) {
  active ??= watch(app, BrowserWindow);
  active.update(initial);
  ++users;
  return {
    update: active.update,
    dispose() {
      if (--users) return;
      active?.dispose();
      active = undefined;
    },
  };
}

/**
 * @param {Electron.App} app
 * @param {typeof Electron.BrowserWindow} BrowserWindow
 */
function watch(app, BrowserWindow) {
  let config = '';
  /** @type {Map<Electron.BrowserWindow, () => void>} */
  const windows = new Map();
  const main = pathToFileURL(join(app.getAppPath(), 'out/renderer/index.html')).href;

  /** @param {Electron.BrowserWindow} win @param {string} script */
  function send(win, script) {
    if (win.isDestroyed() || win.webContents.isDestroyed()) return;
    const url = win.webContents.getURL();
    if (url.split(/[?#]/)[0] !== main || new URL(url).searchParams.has('quickEntry')) return;
    void win.webContents.executeJavaScript(script).catch(() => {
      if (!win.isDestroyed()) console.warn('[zenshi-request-toasts] 桌面提示层加载失败');
    });
  }

  /** @param {unknown} _event @param {Electron.BrowserWindow} win */
  function attach(_event, win) {
    const mount = () => { if (config) send(win, `(${render})(${config})`); };
    function closed() { windows.delete(win); }
    windows.set(win, () => {
      win.off('closed', closed);
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.off('did-finish-load', mount);
        send(win, `(${render})(null)`);
      }
    });
    win.webContents.on('did-finish-load', mount);
    win.once('closed', closed);
    if (!win.webContents.isLoadingMainFrame()) mount();
  }

  /** @param {Record<string, number>} next */
  function update(next) {
    const data = JSON.stringify(next);
    if (data === config) return;
    config = data;
    for (const win of windows.keys()) {
      if (!win.webContents.isLoadingMainFrame()) send(win, `(${render})(${config})`);
    }
  }

  app.on('browser-window-created', attach);
  for (const win of BrowserWindow.getAllWindows()) attach(null, win);
  return {
    update,
    dispose() {
      app.off('browser-window-created', attach);
      for (const detach of windows.values()) detach();
      windows.clear();
    },
  };
}
