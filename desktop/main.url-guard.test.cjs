'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const ORIGIN = 'http://127.0.0.1:5178';
const opened = [];

const handlers = [];

class FakeBrowserWindow {
  constructor() {
    this.once = () => {};
    this.on = () => {};
    this.show = () => {};
    this.loadURL = () => {};
    this.webContents = {
      setWindowOpenHandler: (fn) => {
        handlers.push(fn);
      },
      on: (name, fn) => {
        handlers.push(fn);
      },
      once: () => {},
      loadURL: () => {},
      getBounds: () => ({ x: 0, y: 0, width: 480, height: 900 }),
    };
  }
}

const electronStub = {
  BrowserWindow: FakeBrowserWindow,
  app: {
    requestSingleInstanceLock: () => false,
    quit: () => {},
    getPath: () => '',
    on: () => {},
  },
  Menu: { setApplicationMenu: () => {} },
  Notification: class {},
  dialog: {},
  globalShortcut: {},
  ipcMain: {},
  screen: { getPrimaryDisplay: () => ({ workArea: { width: 1280, height: 900 } }) },
  shell: {
    openExternal: (url) => {
      opened.push(url);
      return Promise.resolve();
    },
  },
};

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') return electronStub;
  return originalLoad.call(this, request, parent, isMain);
};

const main = require('./main.cjs');
Module._load = originalLoad;

test('站外链接与导航按 URL origin 严格判定，拒绝 userinfo 前缀绕过', () => {
  assert.equal(typeof main.isSameOriginHttpUrl, 'function');
  assert.equal(typeof main.isExternalHttpUrl, 'function');

  // 同一源
  assert.equal(main.isSameOriginHttpUrl(`${ORIGIN}/index.html`, ORIGIN), true);
  assert.equal(main.isSameOriginHttpUrl(`${ORIGIN}/?tab=collection`, ORIGIN), true);
  assert.equal(main.isExternalHttpUrl(`${ORIGIN}/index.html`, ORIGIN), false);

  // userinfo 伪装前缀：host 其实是 evil.com，绝不能视为同源
  const spoof = 'http://127.0.0.1:5178@evil.com/';
  assert.equal(main.isSameOriginHttpUrl(spoof, ORIGIN), false);
  assert.equal(main.isExternalHttpUrl(spoof, ORIGIN), true);

  // 端口 / 协议 / 非法 URL
  assert.equal(main.isSameOriginHttpUrl('http://127.0.0.1:5179/', ORIGIN), false);
  assert.equal(main.isSameOriginHttpUrl('javascript:alert(1)', ORIGIN), false);
  assert.equal(main.isSameOriginHttpUrl('file:///C:/Windows/win.ini', ORIGIN), false);
  assert.equal(main.isSameOriginHttpUrl('http://[invalid', ORIGIN), false);
  assert.equal(main.isExternalHttpUrl('javascript:alert(1)', ORIGIN), false);
  assert.equal(main.isExternalHttpUrl('file:///C:/Windows/win.ini', ORIGIN), false);
  assert.equal(main.isExternalHttpUrl('http://[invalid', ORIGIN), false);
  assert.equal(main.isExternalHttpUrl('https://example.com/help', ORIGIN), true);
});

test('窗口处理器：站外 http(s) 放行到系统浏览器，同源与非 http(s) 拒绝', () => {
  assert.equal(typeof main.createWindow, 'function');
  opened.length = 0;
  handlers.length = 0;

  main.createWindow(ORIGIN);
  assert.equal(handlers.length, 2);
  const [openHandler, navigateHandler] = handlers;

  assert.deepEqual(openHandler({ url: 'https://example.com/help' }), { action: 'deny' });
  assert.deepEqual(opened, ['https://example.com/help']);

  opened.length = 0;
  assert.deepEqual(openHandler({ url: `${ORIGIN}/index.html` }), { action: 'deny' });
  assert.deepEqual(openHandler({ url: 'javascript:alert(1)' }), { action: 'deny' });
  assert.deepEqual(openHandler({ url: 'not-a-url' }), { action: 'deny' });
  assert.deepEqual(opened, []);

  const allow = { preventDefault: () => {} };
  let prevented = 0;
  const block = { preventDefault: () => { prevented += 1; } };
  navigateHandler(allow, `${ORIGIN}/index.html`);
  assert.equal(prevented, 0);
  navigateHandler(block, 'http://127.0.0.1:5178@evil.com/');
  navigateHandler(block, 'https://evil.com/');
  navigateHandler(block, 'javascript:alert(1)');
  assert.equal(prevented, 3);
});
