/**
 * 集市 / 积分 HTTP 接口（2026-12-07；2026-12-23 升级）。
 *
 * 统一前缀：`/api/market/*`、`/api/points/*`；除 tick / admin 外全部要求登录态，沿用
 * `authenticate()` 的 Bearer 令牌校验（与 /api/me、/api/collection-groups 同一套）。
 *
 * 管理员裁定：`POST /api/market/admin/disputes/:orderId/resolve`，独立 `MARKET_ADMIN_TOKEN`
 * （未配置 / 太短 / 不匹配一律 403，fail closed），不走普通登录态。
 *
 * 错误形状：`{ ok:false, code, error }`；上架资格不合格额外带 `reason`
 * （chuanwo / unlabeled / medal / unavailable），前端按 reason 出提示。
 */
import { authenticate, type Env, json, readJson, timingSafeEqual } from '../util';
import { mergeBotPointsLedger } from '../botPoints';
import { mergeOnlineStatusLedger } from '../onlineStatus';
import {
  evaluateAndGrantRewards,
  handlePointsRewards,
  mergeRewardPointsLedger,
} from '../pointsRewards';
import {
  MarketError,
  type MarketErrorCode,
  type MarketListingKind,
  addOrderNote,
  cancelListing,
  cancelOrder,
  confirmOrder,
  createListing,
  listListings,
  listOrders,
  listPriceStats,
  openDispute,
  placeOrder,
  rateOrder,
  readLedger,
  readPoints,
  readSellerProfile,
  resolveDispute,
  setSellerStatus,
  shipOrder,
  signIn,
  updateListing,
} from './store';
import { listDemandAlerts } from './demandWatch';

const STATUS: Record<MarketErrorCode, number> = {
  UNAUTHENTICATED: 401,
  INVALID_INPUT: 400,
  INVALID_PRICE: 400,
  NOT_FOUND: 404,
  LISTING_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  NOT_LISTING_OWNER: 403,
  NOT_SELLER: 403,
  NOT_BUYER: 403,
  NOT_ORDER_PARTY: 403,
  CANNOT_BUY_OWN: 403,
  LISTING_NOT_ACTIVE: 409,
  LISTING_HAS_ORDER: 409,
  EGG_ALREADY_LISTED: 409,
  LISTING_BLOCKED: 409,
  LISTING_KIND_LOCKED: 409,
  FREE_LISTING_LIMIT: 409,
  FREE_ORDER_LIMIT: 409,
  FREE_RATE_LIMITED: 429,
  INSUFFICIENT_POINTS: 409,
  ORDER_NOT_SHIPPED: 409,
  ORDER_NOT_SHIPPABLE: 409,
  ORDER_COMPLETED: 409,
  ORDER_CANCELLED: 409,
  CANCEL_NOT_ALLOWED: 409,
  BUYER_ROLE_REQUIRED: 400,
  RATING_NOT_ALLOWED: 409,
  ALREADY_RATED: 409,
  DISPUTE_NOT_ALLOWED: 409,
  DISPUTE_OPEN: 409,
  DISPUTE_NOT_FOUND: 404,
  DISPUTE_ALREADY_RESOLVED: 409,
  INCONSISTENT_BALANCE: 500,
};

const ok = (origin: string | null, data: Record<string, unknown>): Response => {
  const response = json({ ok: true, ...data }, 200, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};

const fail = (
  origin: string | null,
  status: number,
  code: string,
  error: string,
  reason?: string,
): Response => {
  const response = json({ ok: false, code, error, ...(reason ? { reason } : {}) }, status, origin);
  response.headers.set('Cache-Control', 'no-store');
  return response;
};

const toErrorResponse = (error: unknown, origin: string | null): Response => {
  if (error instanceof MarketError) {
    return fail(origin, STATUS[error.code] ?? 500, error.code, error.message, error.reason);
  }
  console.error('market:', error);
  return fail(origin, 500, 'INTERNAL', '服务器出错了');
};

const requiredString = (value: unknown, field: string, maxLength = 256): string => {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new MarketError('INVALID_INPUT', `${field} 无效`);
  }
  return value.trim();
};

const requiredSnapshot = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new MarketError('INVALID_INPUT', '蛋快照无效');
  }
  return value as Record<string, unknown>;
};

const segmentsOf = (request: Request): string[] =>
  new URL(request.url).pathname.split('/').filter(Boolean).slice(2);

export async function handleMarket(
  request: Request,
  env: Env,
  origin: string | null,
): Promise<Response> {
  try {
    const accountId = await authenticate(request, env);
    if (!accountId) throw new MarketError('UNAUTHENTICATED', '未登录');

    const method = request.method.toUpperCase();
    const rest = segmentsOf(request);

    if (rest.length === 1 && rest[0] === 'listings') {
      if (method === 'GET') return ok(origin, { listings: await listListings(env.DB) });
      if (method === 'POST') {
        const body = (await readJson<Record<string, unknown>>(request)) ?? {};
        let kind: MarketListingKind | undefined;
        if (body.kind !== undefined) {
          if (body.kind !== 'points' && body.kind !== 'free') {
            throw new MarketError('INVALID_INPUT', '挂单类型只能是积分出售或免费赠送');
          }
          kind = body.kind;
        }
        const listing = await createListing(env.DB, {
          accountId,
          eggKey: requiredString(body.eggKey, 'eggKey'),
          eggSnapshot: requiredSnapshot(body.eggSnapshot),
          price: body.price as number | undefined,
          ...(kind ? { kind } : {}),
          ...(typeof body.note === 'string' ? { note: body.note } : {}),
        });
        return ok(origin, { listing });
      }
      throw new MarketError('NOT_FOUND', '没有这个接口');
    }

    if (rest.length === 2 && rest[0] === 'listings') {
      const listingId = requiredString(rest[1], 'listingId', 64);
      if (method === 'PATCH') {
        const body = (await readJson<Record<string, unknown>>(request)) ?? {};
        return ok(origin, {
          listing: await updateListing(env.DB, accountId, listingId, {
            ...(body.price !== undefined ? { price: body.price } : {}),
            ...(body.note !== undefined ? { note: body.note } : {}),
          }),
        });
      }
      if (method === 'DELETE') {
        return ok(origin, { listing: await cancelListing(env.DB, accountId, listingId) });
      }
      throw new MarketError('NOT_FOUND', '没有这个接口');
    }

    if (rest.length === 1 && rest[0] === 'orders') {
      if (method === 'GET') return ok(origin, { orders: await listOrders(env.DB, accountId) });
      if (method === 'POST') {
        const body = (await readJson<Record<string, unknown>>(request)) ?? {};
        const listingId = requiredString(body.listingId, 'listingId', 64);
        const result = await placeOrder(env.DB, {
          buyerAccountId: accountId,
          listingId,
          buyerRole: body.buyerRole as string | undefined,
          buyerContact: body.buyerContact as string | undefined,
          buyerNote: body.buyerNote as string | undefined,
        });
        return ok(origin, { order: result.order, points: result.points });
      }
      throw new MarketError('NOT_FOUND', '没有这个接口');
    }

    if (rest.length === 3 && rest[0] === 'orders' && method === 'POST') {
      const orderId = requiredString(rest[1], 'orderId', 64);
      if (rest[2] === 'ship') {
        return ok(origin, { order: await shipOrder(env.DB, accountId, orderId) });
      }
      if (rest[2] === 'confirm') {
        const result = await confirmOrder(env.DB, accountId, orderId);
        return ok(origin, { order: result.order, points: result.points });
      }
      if (rest[2] === 'cancel') {
        const result = await cancelOrder(env.DB, accountId, orderId);
        return ok(origin, { order: result.order, points: result.points });
      }
      if (rest[2] === 'rate') {
        const body = (await readJson<Record<string, unknown>>(request)) ?? {};
        const result = await rateOrder(env.DB, accountId, orderId, {
          rating: body.rating,
          note: body.note,
        });
        return ok(origin, { rating: result.rating, sellerStats: result.sellerStats });
      }
      if (rest[2] === 'dispute') {
        const body = (await readJson<Record<string, unknown>>(request)) ?? {};
        const result = await openDispute(env.DB, accountId, orderId, {
          reason: body.reason,
          statement: body.statement,
        });
        return ok(origin, { order: result.order, dispute: result.dispute });
      }
      if (rest[2] === 'notes') {
        const body = (await readJson<Record<string, unknown>>(request)) ?? {};
        return ok(origin, {
          note: await addOrderNote(env.DB, accountId, orderId, body.body),
        });
      }
      throw new MarketError('NOT_FOUND', '没有这个接口');
    }

    if (rest.length === 2 && rest[0] === 'sellers' && method === 'GET') {
      const sellerId = requiredString(rest[1], 'sellerId', 64);
      return ok(origin, { seller: await readSellerProfile(env.DB, sellerId) });
    }

    if (rest.length === 2 && rest[0] === 'seller' && rest[1] === 'status' && method === 'POST') {
      const body = (await readJson<Record<string, unknown>>(request)) ?? {};
      return ok(origin, {
        sellerStatus: await setSellerStatus(env.DB, accountId, {
          ...(body.available !== undefined ? { available: body.available } : {}),
          ...(body.scheduleText !== undefined ? { scheduleText: body.scheduleText } : {}),
        }),
      });
    }

    if (rest.length === 1 && rest[0] === 'price-stats' && method === 'GET') {
      return ok(origin, { stats: await listPriceStats(env.DB) });
    }

    if (rest.length === 1 && rest[0] === 'demand-alerts' && method === 'GET') {
      // 2026-12-23 M3：只返回当前登录账号自己的到货/降价提醒（最近 20 条，公开挂单摘要）。
      return ok(origin, { alerts: await listDemandAlerts(env.DB, accountId, 20) });
    }

    throw new MarketError('NOT_FOUND', '没有这个接口');
  } catch (error) {
    return toErrorResponse(error, origin);
  }
}

/** 管理员裁定入口：独立 token，fail closed；普通登录用户拿不到这里的能力。 */
export async function handleMarketAdmin(
  request: Request,
  env: Env,
  origin: string | null,
): Promise<Response> {
  try {
    const secret = env.MARKET_ADMIN_TOKEN;
    const provided = request.headers.get('Authorization') ?? '';
    if (!secret || secret.length < 24 || !timingSafeEqual(provided, `Bearer ${secret}`)) {
      return fail(origin, 403, 'FORBIDDEN', '管理员凭据无效');
    }
    const method = request.method.toUpperCase();
    const rest = segmentsOf(request);
    if (
      method === 'POST' &&
      rest.length === 4 &&
      rest[0] === 'admin' &&
      rest[1] === 'disputes' &&
      rest[3] === 'resolve'
    ) {
      const orderId = requiredString(rest[2], 'orderId', 64);
      const body = (await readJson<Record<string, unknown>>(request)) ?? {};
      if (body.resolution !== 'refund' && body.resolution !== 'release') {
        throw new MarketError('INVALID_INPUT', '裁定结果无效');
      }
      const result = await resolveDispute(env.DB, {
        orderId,
        resolution: body.resolution,
        resolver: 'admin',
        resolutionNote: typeof body.resolutionNote === 'string' ? body.resolutionNote : '',
      });
      return ok(origin, { order: result.order, dispute: result.dispute });
    }
    throw new MarketError('NOT_FOUND', '没有这个接口');
  } catch (error) {
    return toErrorResponse(error, origin);
  }
}

export async function handlePoints(
  request: Request,
  env: Env,
  origin: string | null,
): Promise<Response> {
  try {
    const accountId = await authenticate(request, env);
    if (!accountId) throw new MarketError('UNAUTHENTICATED', '未登录');

    const method = request.method.toUpperCase();
    const rest = segmentsOf(request);

    if (rest.length === 0 && method === 'GET') {
      return ok(origin, { points: await readPoints(env.DB, accountId) });
    }
    if (rest.length === 1 && rest[0] === 'ledger' && method === 'GET') {
      const ledger = await readLedger(env.DB, accountId);
      const withBot = await mergeBotPointsLedger(env.DB, accountId, ledger);
      const withRewards = await mergeRewardPointsLedger(env.DB, accountId, withBot);
      return ok(origin, {
        ledger: await mergeOnlineStatusLedger(env.DB, accountId, withRewards),
      });
    }
    if (
      (rest.length === 1 && rest[0] === 'rewards' && method === 'GET') ||
      (rest.length === 2 && rest[0] === 'rewards' && rest[1] === 'claim' && method === 'POST')
    ) {
      return handlePointsRewards(request, env, origin);
    }
    if (rest.length === 1 && rest[0] === 'signin' && method === 'POST') {
      const now = Date.now();
      const result = await signIn(env.DB, accountId, now);
      let points = result.points;
      if (result.signedIn) {
        try {
          const granted = await evaluateAndGrantRewards(env.DB, accountId, now);
          if (granted.newlyGrantedTotal > 0) {
            points = await readPoints(env.DB, accountId, now);
          }
        } catch (error) {
          console.error('points signin rewards:', error);
        }
      }
      return ok(origin, {
        signedIn: result.signedIn,
        alreadySignedIn: result.alreadySignedIn,
        pointsAwarded: result.pointsAwarded,
        day: result.day,
        points,
      });
    }
    throw new MarketError('NOT_FOUND', '没有这个接口');
  } catch (error) {
    return toErrorResponse(error, origin);
  }
}
