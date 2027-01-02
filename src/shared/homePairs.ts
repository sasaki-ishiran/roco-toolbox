import { invokeOrThrow, RocoBridgeError } from './rustBridge.js';
import type { HomeEgg } from '../domain/types';
import type { PatrolPair, PatrolScene, PatrolSceneSource } from './eggPatrol';

/**
 * 服务端返回的「rc 上报 / 巡查缓存」家园配窝快照。
 *
 * 只带配窝需要的亲本（含物种/性格/声音/高重/窝）和地上蛋数；
 * 客户端把它投影成 `AccountSnapshot.home`，再按 capturedAt 与本机抓包合并。
 */
export interface RemoteHomePairs {
  uid: string;
  accountName: string;
  /** ISO 时间：最近一次有效家园场景的时间（服务端收到/巡查到的时间）。 */
  capturedAt: string;
  source: PatrolSceneSource;
  pairs: PatrolPair[];
  sceneEggs: HomeEgg[];
}

export function remoteHomeFromScene(
  uid: string,
  accountName: string,
  scene: PatrolScene,
  source: PatrolSceneSource,
): RemoteHomePairs {
  const input = {
    capturedAt: scene.capturedAt,
    eggs: scene.eggs.map(({ actorId, nestId, nestConfigId }) => ({ actorId, nestId, nestConfigId })),
  };
  const result = invokeOrThrow('remoteHomeFromScene', [uid, accountName, input, source]) as
    | RemoteHomePairs | { error: string } | null;
  if (result && typeof result === 'object') {
    if ('error' in result) throw new RangeError(result.error);
    if (typeof result.capturedAt === 'string' && Array.isArray(result.sceneEggs)) {
      return { ...result, pairs: scene.pairs };
    }
  }
  throw new RocoBridgeError('remoteHomeFromScene', 'invalid-result');
}
