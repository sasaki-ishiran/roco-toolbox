import { afterEach, describe, expect, test } from 'vitest';
import { appUpdateSnapshot, checkAppUpdate, currentAppVersion } from './appUpdate';

describe('appUpdate Android JS bridge 绑定调用回归', () => {
  afterEach(() => {
    delete window.RocoUpdate;
  });

  test('version() 与 check() 必须绑定在 window.RocoUpdate 上调用，避免 WebView 报 non-injected object', () => {
    let checked = false;
    const bridge = {
      version(this: unknown) {
        if (this !== bridge) {
          throw new Error("Error invoking version: Java bridge method can't be invoked on a non-injected object");
        }
        return '1.6.5 (50)';
      },
      check(this: unknown) {
        if (this !== bridge) {
          throw new Error("Error invoking check: Java bridge method can't be invoked on a non-injected object");
        }
        checked = true;
      },
    };
    window.RocoUpdate = bridge;

    expect(currentAppVersion()).toBe('1.6.5');
    expect(checkAppUpdate()).toBe(true);
    expect(checked).toBe(true);
    expect(appUpdateSnapshot().state).toBe('checking');
  });
});
