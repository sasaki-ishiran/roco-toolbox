// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { handleCollectionGroups } from './collectionGroups';
import { asD1, openFullDb } from './market/testing/sqliteD1';
import { sha256Hex, type Env } from './util';

/**
 * 合法 JSON 但不是对象（null / [] / 数字）的请求体应返回 400 而非 TypeError → 500。
 * 覆盖 handleJoin / handlePreviewInvite / handleProfile 三处 readJsonBody 直转 Record。
 */
const TOKEN = 'cg-token-0123456789';

async function openEnv(): Promise<{ db: ReturnType<typeof openFullDb>; env: Env }> {
  const db = openFullDb();
  db.prepare('INSERT INTO tokens (token_hash, account_id, created_at, last_used_at) VALUES (?, ?, ?, ?)')
    .run(await sha256Hex(TOKEN), 'acc-seller', 0, 0);
  const base = asD1(db);
  // asD1.batch 只返回 meta，不返回 SELECT results；findCollectionGroup 用 batch 读组行，补齐以便跑到请求体校验。
  const DB = new Proxy(base, {
    get(target, prop) {
      if (prop !== 'batch') return Reflect.get(target, prop);
      return async (statements: Array<{ sql: string; params?: unknown[]; run(): Promise<{ meta: { changes: number } }> }>) => {
        const out: Array<{ results?: unknown[]; meta: { changes: number } }> = [];
        for (const statement of statements) {
          if (/^\s*SELECT\b/i.test(statement.sql)) {
            out.push({ results: db.prepare(statement.sql).all(...(statement.params ?? [])), meta: { changes: 0 } });
          } else {
            out.push(await statement.run());
          }
        }
        return out;
      };
    },
  });
  return { db, env: { DB } as unknown as Env };
}

function request(method: string, path: string, body: unknown): Request {
  return new Request(`https://roco-toolbox.pages.dev${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify(body),
  });
}

const routes: Array<[string, string]> = [
  ['POST', '/api/collection-groups/join'],
  ['POST', '/api/collection-groups/invite/preview'],
  ['PUT', '/api/collection-groups/g1/profile/me'],
];

describe('collection-groups 请求体对象校验', () => {
  for (const [method, path] of routes) {
    for (const body of [null, [], 123]) {
      test(`${method} ${path} body=${JSON.stringify(body)} 返回 400`, async () => {
        const { db, env } = await openEnv();
        const response = await handleCollectionGroups(request(method, path, body), env, null);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
        db.close();
      });
    }
  }
});
