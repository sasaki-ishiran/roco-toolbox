import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// jsdom has no bundled @types in this repo.
// @ts-expect-error jsdom is a dev dependency without type declarations
import { JSDOM } from 'jsdom';
import { describe, expect, test } from 'vitest';

const root = process.cwd();
const annotatorJs = readFileSync(resolve(root, 'tools/annotator/annotator.js'), 'utf8');
const indexCss = readFileSync(resolve(root, 'src/index.css'), 'utf8');
const annotatorCss = readFileSync(resolve(root, 'tools/annotator/mobile-annotator.css'), 'utf8');
const previewCss = readFileSync(resolve(root, 'docs/preview/mobile-annotator.css'), 'utf8');

describe('RV-112 PR112 标注工具全宽度统一悬浮', () => {
  test.each([
    [1280, 800],
    [390, 844],
  ])('PR112 在 %ix%i 下注入空态悬浮根并标记 mobile-ann', async (width, height) => {
    const dom = new JSDOM('<!doctype html><body></body>', {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      url: 'http://localhost/',
    });
    try {
      Object.defineProperty(dom.window, 'innerWidth', { value: width, configurable: true });
      Object.defineProperty(dom.window, 'innerHeight', { value: height, configurable: true });
      dom.window.eval(annotatorJs);
      await new Promise<void>((resolve) => {
        if (dom.window.document.readyState !== 'loading') resolve();
        else dom.window.document.addEventListener('DOMContentLoaded', () => resolve(), { once: true });
      });
      expect(dom.window.document.body.classList.contains('mobile-ann')).toBe(true);
      expect(dom.window.document.querySelector('#ma-fabs')).not.toBeNull();
      expect(dom.window.document.querySelector('#ma-root')).not.toBeNull();
    } finally {
      dom.window.close();
    }
  });

  test('PR112 源码无宽度门槛、两份 CSS 无宽屏隐藏规则且尺寸不变', () => {
    expect(annotatorJs).not.toContain('MAX_W');
    expect(annotatorJs).not.toMatch(/window\.innerWidth\s*<=/);
    expect(annotatorJs).not.toContain('min-width:601px');
    expect(annotatorCss).not.toContain('min-width: 601px');
    expect(previewCss).not.toContain('min-width: 601px');
    expect(annotatorCss).toContain('width: 36px;');
    expect(annotatorCss).toContain('width: 104px;');
    expect(annotatorCss).toContain('max-height: 176px;');
  });
});

describe('RV-112 PR113 右栏宽度与侧栏账号字号', () => {
  test('PR113 右栏 4 处 clamp，不再有固定 213px；账号字号 11px', () => {
    expect(indexCss.match(/clamp\(213px, 20vw, 320px\)/g) ?? []).toHaveLength(4);
    expect(indexCss).not.toMatch(/minmax\(0,\s*1fr\)\s+213px/);
    expect(indexCss).toMatch(/\.dashboard-rail-account-more\s*\{\s*font-size:\s*11px/);
    expect(indexCss).toMatch(/\.dashboard-rail-account-count\s*\{\s*font-size:\s*11px/);
    expect(indexCss).not.toMatch(/\.dashboard-rail-account-more\s*\{\s*font-size:\s*0\.6rem/);
    expect(indexCss).not.toMatch(/\.dashboard-rail-account-count\s*\{\s*font-size:\s*0\.62rem/);
  });
});
