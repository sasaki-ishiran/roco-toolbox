/**
 * 洛克工具箱 API 路由（Cloudflare Pages Functions + D1）
 *
 * 为什么挂在 Pages 而不是独立 Worker：`*.workers.dev` 在国内网络被墙（实测 DNS 被污染、连接超时），
 * 而 `*.pages.dev` 可直连。API 与前端同域还能免掉 CORS。
 *
 * 路由：
 *   GET  /api/health
 *   POST /api/event                     埋点（匿名 deviceId 即可）
 *   GET  /api/stats?days=7&exclude=id  看板数据（账号口径；exclude 剔掉测试号；令牌走 Authorization 头）
 *   POST /api/auth/signup               注册（用户名 + 密码）
 *   POST /api/auth/login                登录（用户名 + 密码换令牌）
 *   POST /api/auth/setup                老账号补设用户名密码（需登录）
 *   POST /api/auth/password             修改密码（需登录）
 *   POST /api/auth/register             旧 APK 的开号（返回一次性恢复码 + 令牌）
 *   POST /api/auth/recover              旧 APK 用恢复码换令牌
 *   POST /api/auth/rotate               旧 APK 重新生成恢复码（需登录）
 *   POST /api/auth/logout               撤销当前令牌
 *   GET  /api/me                        账号信息（需登录）
 *   DELETE /api/account                 注销账号（清空该账号全部云端数据）
 *   GET  /api/sync[?full=1]             取云端快照（需登录）
 *   PUT  /api/sync                      写云端快照（需登录，带 baseVersion）
 *   GET  /api/home-pairs                我绑定的游戏账号最新家园配窝（rc 上报/巡查缓存；需登录）
 *   GET  /api/mother-groups             我加入的母本共享小组（需登录，只含母本组）
 *   GET  /api/collection-groups         我加入的小组（母本组 / 种公组，需登录）
 *   GET  /api/manual-pairs              我的手动配对（需登录；可带角色 / 物种 / includeDeleted）
 *   PUT  /api/manual-pairs              写入 / 覆盖 / 复活手动配对（需登录）
 *   DELETE /api/manual-pairs/:id        软删手动配对（需登录）
 *   GET  /api/market/listings           在售挂单（需登录）
 *   POST /api/market/tick               定时任务（外部每分钟调用，Bearer MARKET_TICK_TOKEN）
 *   POST /api/market/listings           上架（需登录；资格不合格带 reason）
 *   PATCH /api/market/listings/:id      改价（需登录；已有订单时 409）
 *   DELETE /api/market/listings/:id     下架（需登录；已有订单时 409）
 *   GET  /api/market/orders             我的订单（买 / 卖两侧，需登录）
 *   POST /api/market/orders             下单（需登录，进入结算中）
 *   POST /api/market/orders/:id/ship    卖家发货（需登录）
 *   POST /api/market/orders/:id/confirm 买家确认收货（需登录；settling → shipped → completed）
 *   POST /api/market/orders/:id/cancel  撤单 / 取消并全额退回（需登录）
 *   GET  /api/points                    可用 / 结算中（需登录）
 *   GET  /api/points/ledger             积分流水（需登录）
 *   POST /api/points/signin             每日签到 +50（需登录，当日幂等）
 *   GET  /api/points/rewards            积分过渡礼包 / 新手里程碑 / 轻量周期任务与邀请进度（需登录）
 *   POST /api/points/rewards/claim      幂等检查并发放当前可领积分奖励（需登录）
 *   POST /api/points/rewards/invite/claim 填写好友邀请码（注册 7 天内新号，需登录）
 *   GET  /api/blessings                 精灵赐福公共池列表（登录可选，带登录返回 mine）
 *   POST /api/blessings                 发布可赐福精灵（需登录）
 *   PATCH /api/blessings/:id            手动改性格并标注「使用道具修改」（仅发布者）
 *   DELETE /api/blessings/:id           下架可赐福精灵（仅发布者）
 *   POST /api/blessings/revoke          批量撤回自己发布的精灵（仅发布者，最多 500/次）
 */
import {
  handleChangePassword,
  handleDeleteAccount,
  handleLogin,
  handleLogout,
  handleMe,
  handleRecover,
  handleRegister,
  handleRotate,
  handleSetup,
  handleSignup,
} from './auth';
import { handleBlessings } from './blessings';
import { handleBotPointsUser } from './botPoints';
import { handleCollectionGroups } from './collectionGroups';
import { handleEggBotBridge } from './eggBotBridge';
import { handleEvent, handleStats } from './events';
import { handleHomePairs } from './homePairs';
import { handleMarket, handleMarketAdmin, handlePoints } from './market/http';
import { handleMarketTick } from './market/tick';
import { handleManualPairs } from './manualPairs/http';
import { handleMotherGroups } from './motherGroups';
import { handleOnlineStatus } from './onlineStatus';
import { handlePointsRewards } from './pointsRewards';
import { handleSyncGet, handleSyncPut } from './sync';
import { type Env, corsHeaders, fail, json, resolveOrigin } from './util';

export async function route(request: Request, env: Env): Promise<Response> {
  let origin: string | null = null;
  try {
    origin = resolveOrigin(request, env);
    return await routeInner(request, env, origin);
  } catch (error) {
    console.error('[api] unhandled route error', error);
    return json({ ok: false, error: '服务暂时开小差，请稍后重试' }, 500, origin);
  }
}

async function routeInner(request: Request, env: Env, origin: string | null): Promise<Response> {
  if (request.method.toUpperCase() === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  const { pathname } = new URL(request.url);
  const method = request.method.toUpperCase();

  if (pathname === '/api/health') return json({ ok: true, at: Date.now() }, 200, origin);
  if (pathname.startsWith('/api/egg-bot/')) return handleEggBotBridge(request, env);
  if (pathname === '/api/stats' && method === 'GET') return handleStats(request, env);
  if (pathname === '/api/event' && method === 'POST') return handleEvent(request, env, origin);

  if (pathname === '/api/auth/signup' && method === 'POST') return handleSignup(request, env, origin);
  if (pathname === '/api/auth/login' && method === 'POST') return handleLogin(request, env, origin);
  if (pathname === '/api/auth/setup' && method === 'POST') return handleSetup(request, env, origin);
  if (pathname === '/api/auth/password' && method === 'POST') return handleChangePassword(request, env, origin);
  if (pathname === '/api/auth/register' && method === 'POST') return handleRegister(request, env, origin);
  if (pathname === '/api/auth/recover' && method === 'POST') return handleRecover(request, env, origin);
  if (pathname === '/api/auth/rotate' && method === 'POST') return handleRotate(request, env, origin);
  if (pathname === '/api/auth/logout' && method === 'POST') return handleLogout(request, env, origin);
  if (pathname === '/api/account' && method === 'DELETE') return handleDeleteAccount(request, env, origin);
  if (pathname === '/api/me' && method === 'GET') return handleMe(request, env, origin);

  if (pathname === '/api/sync' && method === 'GET') return handleSyncGet(request, env, origin);
  if (pathname === '/api/sync' && method === 'PUT') return handleSyncPut(request, env, origin);
  // 家园配窝（rc 上报 / 巡查缓存）：只读当前登录账号绑定的小组游戏账号，需要登录
  if (pathname === '/api/home-pairs') return handleHomePairs(request, env, origin);

  // 多人母本资源共享：全部需要登录，权限与子路由在 handleMotherGroups 内处理
  if (pathname === '/api/mother-groups' || pathname.startsWith('/api/mother-groups/')) {
    return handleMotherGroups(request, env, origin);
  }

  // 小组收集二期：两类小组共用外壳；旧接口只读写母本组
  if (pathname === '/api/collection-groups' || pathname.startsWith('/api/collection-groups/')) {
    return handleCollectionGroups(request, env, origin);
  }

  // 手动配对（2026-12-13）：待标注「＋ 手动指定父母」跨设备同步，全部需登录
  if (pathname === '/api/manual-pairs' || pathname.startsWith('/api/manual-pairs/')) {
    return handleManualPairs(request, env, origin);
  }

  // 精灵赐福公共池（2026-12-28）：发布/改性格/下架需登录，浏览可选登录
  if (pathname === '/api/blessings' || pathname.startsWith('/api/blessings/')) {
    return handleBlessings(request, env, origin);
  }

  // 集市一期：挂单 / 订单 / 积分（全部需登录，权限在 handler 内判定）
  // tick 走独立密钥，不要求登录态，必须在 handleMarket 之前拦。
  if (pathname === '/api/market/tick') {
    return handleMarketTick(request, env);
  }
  // 管理员争议裁定：独立 token、fail closed，必须在普通登录态 handleMarket 之前拦。
  if (pathname.startsWith('/api/market/admin/')) {
    return handleMarketAdmin(request, env, origin);
  }
  if (pathname === '/api/market' || pathname.startsWith('/api/market/')) {
    return handleMarket(request, env, origin);
  }
  if (
    (pathname === '/api/points/rewards' && method === 'GET') ||
    (pathname === '/api/points/rewards/claim' && method === 'POST') ||
    (pathname === '/api/points/rewards/invite/claim' && method === 'POST')
  ) {
    return handlePointsRewards(request, env, origin);
  }
  if (pathname === '/api/points' || pathname.startsWith('/api/points/')) {
    return handlePoints(request, env, origin);
  }
  // 小阿布 QQ 群积分：绑定码 / 绑定查看与解除（需登录；机器人桥接在 /api/egg-bot/ 下）
  if (pathname === '/api/bot-points' || pathname.startsWith('/api/bot-points/')) {
    return handleBotPointsUser(request, env, origin);
  }
  // 付费查游戏在线状态（10 分钟全站共享缓存，命中免费，实时查 5 积分，需登录）
  if (pathname === '/api/online-status' || pathname === '/api/online-status/query') {
    return handleOnlineStatus(request, env, origin);
  }

  return fail('没有这个接口', 404, origin);
}
