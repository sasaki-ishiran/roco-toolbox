// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { handleEvent } from './events';
import { asD1, openFullDb } from './market/testing/sqliteD1';
import { sha256Hex, type Env } from './util';

const TOKEN = 'event-token-0123456789';

async function openEnv(): Promise<{ db: ReturnType<typeof openFullDb>; env: Env }> {
  const db = openFullDb();
  db.prepare('INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)')
    .run(await sha256Hex(TOKEN), 'acc-seller', 0, 0);
  return { db, env: { DB: asD1(db) } as unknown as Env };
}

function post(body: unknown): Request {
  return new Request('https://roco-toolbox.pages.dev/api/event', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
}

describe('handleEvent 入参类型守卫', () => {
  test('deviceId 非字符串返回 400，不抛 500', async () => {
    const { db, env } = await openEnv();
    const response = await handleEvent(post({ deviceId: 123, events: [{ name: 'open' }] }), env, null);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false });
    db.close();
  });

  test('events 非数组返回 400，不抛 500', async () => {
    const { db, env } = await openEnv();
    const response = await handleEvent(post({ deviceId: 'dev-1', events: 'open' }), env, null);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ ok: false });
    db.close();
  });

  test('appVersion / platform 非字符串、event 为 null 或非对象时不抛 500', async () => {
    const { db, env } = await openEnv();
    const response = await handleEvent(post({
      deviceId: 'dev-1',
      appVersion: 42,
      platform: ['ios'],
      events: [null, 123, [], { name: 456 }, { name: 'open' }, { name: 'tap', props: { a: 1 } }],
    }), env, null);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, stored: 2 });
    const rows = db.prepare('SELECT name, app_version, platform FROM events ORDER BY name').all() as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ name: 'open', app_version: '', platform: '' });
    expect(rows[1]).toMatchObject({ name: 'tap', app_version: '', platform: '' });
    db.close();
  });
});
