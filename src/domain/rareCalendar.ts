import type { AccountSnapshot } from './parseBackup';
import type { OwnedPet } from './types';

/**
 * 珍稀精灵刷新日历（2026-12-26 用户口径）：
 * - 炫彩：非棱镜球、野外捕捉（自己世界 / 他人世界）的炫彩精灵，视为大世界刷新的珍稀精灵，自动进入日历；
 * - 异色：不自动入历；玩家可在「从采集记录选择」里勾选野外捕捉的异色加入，或「手动选日期添加」。
 *   抓包字段无法区分「大世界自然生成」与「刷取保底」，候选全列、由玩家自行判断（2026-12-27 用户确认恢复全部野外异色候选）。
 * 本文件只做纯函数，不碰存储与界面。
 *
 * 账号归属（2026-12-26 用户口径）：抓在「他人世界」的野外精灵，刷新属于**世界主人**，
 * 捕捉者只是顺手抓走。例如千度月在哈基米的世界的异色帽兜娃娃（field 68 = 哈基米），
 * 日历里要记在哈基米名下，同时保留「捕捉者：千度月」。自己世界/手动记录仍归捕捉账号。
 */

export type RareColorKind = '炫彩' | '异色';

export interface RareEvent {
  /** auto:<账号>:<捕获ID> / picked:<账号>:<捕获ID> / manual:<uuid> */
  id: string;
  origin: 'auto' | 'picked' | 'manual';
  /** 归属账号 = 刷新所在世界的账号（他人世界归世界主人；自己世界归捕捉者） */
  account: string;
  /** 捕捉者账号：仅当与世界主人不同时填写（如他人世界被别的账号抓走） */
  catcher?: string;
  /** UTC ISO；展示一律换算北京时间 */
  occurredAt: string;
  /** 北京时间 YYYY-MM-DD */
  date: string;
  /** 北京时间 HH:mm:ss */
  time: string;
  petName: string;
  speciesId?: number;
  kind: RareColorKind;
  /** 异色记录若用棱镜球捕捉，附带炫彩——炫彩是人为（棱镜球）加的、不是自然刷新；界面备注提示 */
  prismColorful?: boolean;
  /** 炫彩样式（如「爱心 No.04 蓝红」「赛季 圣龙宝藏」）与炫彩色卡图 URL（2026-12-27） */
  colorfulStyle?: string;
  colorfulCardImage?: string;
  nature?: string;
  level?: number;
  location?: string;
  sourceLabel?: string;
  ballLabel?: string;
  note?: string;
}

/** 玩家在本地追加的日历记录（异色：勾选采集记录 或 手动填写日期）。 */
export interface RareManualEntry {
  id: string;
  account: string;
  petName: string;
  speciesId?: number;
  /** UTC ISO */
  occurredAt: string;
  note?: string;
  /** 勾选采集记录时带上捕获 ID，用于去重（同一只不能重复加入） */
  linkedCaptureId?: string;
  /** 勾选「他人世界」的采集记录时，捕捉者账号（与归属账号不同才有） */
  catcher?: string;
  kind?: RareColorKind;
  /** 该异色捕捉时用了棱镜球、附带炫彩（非自然刷新） */
  prismColorful?: boolean;
  colorfulStyle?: string;
  colorfulCardImage?: string;
  nature?: string;
  level?: number;
  location?: string;
  sourceLabel?: string;
  ballLabel?: string;
}

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

export function beijingDateTime(iso: string): { date: string; time: string } | null {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t + BEIJING_OFFSET_MS);
  const s = d.toISOString();
  return { date: s.slice(0, 10), time: s.slice(11, 19) };
}

/** 野外·他人世界：刷新属于世界主人，捕捉者不算世界归属。 */
export function isOtherWorldWild(pet: Pick<OwnedPet, 'sourceType' | 'sourceTypeId'>): boolean {
  if (pet.sourceTypeId === 2) return true;
  return typeof pet.sourceType === 'string' && pet.sourceType.includes('他人世界');
}

/**
 * 世界归属账号：野外捕捉·他人世界带世界主人名（field 68）时归世界主人，其余归捕捉者账号。
 * 返回 `{ account, catcher }`，catcher 仅在归属账号与捕捉账号不同时存在。
 */
export function worldAccountOf(
  catcherAccount: string,
  pet: Pick<OwnedPet, 'sourceType' | 'sourceTypeId' | 'worldOwnerName'>,
): { account: string; catcher?: string } {
  const owner = isOtherWorldWild(pet) && typeof pet.worldOwnerName === 'string' ? pet.worldOwnerName.trim() : '';
  if (!owner || owner === catcherAccount) return { account: catcherAccount };
  return { account: owner, catcher: catcherAccount };
}

/** 来源是否为野外捕捉（field 67 = 1 自己世界 / 2 他人世界；老数据只有文本时按「野外」前缀兜底）。 */
export function isWildSource(pet: Pick<OwnedPet, 'sourceType' | 'sourceTypeId'>): boolean {
  if (pet.sourceTypeId === 1 || pet.sourceTypeId === 2) return true;
  return typeof pet.sourceType === 'string' && pet.sourceType.startsWith('野外');
}

/** 棱镜球系列（含 S5 赛季棱镜球 100293 等，球名统一带「棱镜」二字）。 */
export function isPrismBallName(name: string | undefined): boolean {
  return typeof name === 'string' && name.includes('棱镜');
}

const captureKeyOf = (account: string, pet: OwnedPet): string => {
  const cid = pet.captureId ?? `${pet.gameId}:${pet.name}:${pet.obtainedAt ?? ''}`;
  return `${account}:${cid}`;
};

/** 自动入历：野外捕捉 + 炫彩 + 非棱镜球 + 有获得时间。 */
export function isAutoRarePet(pet: OwnedPet): boolean {
  if (!isWildSource(pet)) return false;
  if (!pet.isColorful) return false;
  if (isPrismBallName(pet.acquisitionBallName)) return false;
  return beijingDateTime(pet.obtainedAt ?? '') !== null;
}

/** 炫彩样式文本：粒子/形状 + 编号 + 配色，去重后拼接（如「爱心 No.04 蓝红」「赛季 圣龙宝藏」）。 */
export function colorfulStyleOf(pet: Pick<OwnedPet, 'colorfulParticle' | 'colorfulColorNo' | 'colorfulColor'>): string | undefined {
  const parts: string[] = [];
  for (const part of [pet.colorfulParticle, pet.colorfulColorNo, pet.colorfulColor]) {
    const text = typeof part === 'string' ? part.trim() : '';
    if (text && !parts.includes(text)) parts.push(text);
  }
  return parts.length ? parts.join(' ') : undefined;
}

export function autoRareEventOf(account: string, pet: OwnedPet): RareEvent | null {
  if (!isAutoRarePet(pet)) return null;
  const bj = beijingDateTime(pet.obtainedAt ?? '');
  if (!bj) return null;
  const { account: owner, catcher } = worldAccountOf(account, pet);
  return {
    id: `auto:${captureKeyOf(account, pet)}`,
    origin: 'auto',
    account: owner,
    ...(catcher ? { catcher } : {}),
    occurredAt: pet.obtainedAt!,
    date: bj.date,
    time: bj.time,
    petName: pet.name,
    speciesId: pet.gameId,
    kind: pet.isShiny ? '异色' : '炫彩',
    ...(pet.isShiny && pet.isColorful ? { prismColorful: true } : {}),
    ...(pet.isColorful ? { colorfulStyle: colorfulStyleOf(pet), colorfulCardImage: pet.colorfulCardImage || undefined } : {}),
    nature: pet.nature || undefined,
    level: pet.acquisitionLevel,
    location: pet.acquisitionLocationName || undefined,
    sourceLabel: pet.sourceType || undefined,
    ballLabel: pet.acquisitionBallName || undefined,
  };
}

export function autoRareEvents(snapshots: readonly AccountSnapshot[]): RareEvent[] {
  const out: RareEvent[] = [];
  for (const snap of snapshots) {
    for (const pet of snap.pets ?? []) {
      const ev = autoRareEventOf(snap.accountName, pet);
      if (ev) out.push(ev);
    }
  }
  return out.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
}

/** 「从采集记录选择」的候选：野外捕捉 + 异色（非自动入历的纯炫彩不列）。 */
export interface WildShinyCandidate {
  key: string;
  /** 归属账号（他人世界归世界主人） */
  account: string;
  /** 捕捉者账号（仅他人世界且与世界主人不同才有） */
  catcher?: string;
  petName: string;
  speciesId: number;
  occurredAt: string;
  date: string;
  time: string;
  kind: RareColorKind;
  /** 棱镜球附带炫彩（异色仍只显示「异色」，备注提示） */
  prismColorful?: boolean;
  nature?: string;
  level?: number;
  location?: string;
  sourceLabel?: string;
  ballLabel?: string;
  isPrismBall: boolean;
}

export function listWildShinyCandidates(snapshots: readonly AccountSnapshot[]): WildShinyCandidate[] {
  const out: WildShinyCandidate[] = [];
  for (const snap of snapshots) {
    for (const pet of snap.pets ?? []) {
      if (!isWildSource(pet) || !pet.isShiny) continue;
      if (isAutoRarePet(pet)) continue;
      const bj = beijingDateTime(pet.obtainedAt ?? '');
      if (!bj) continue;
      const { account: owner, catcher } = worldAccountOf(snap.accountName, pet);
      const isPrismBall = isPrismBallName(pet.acquisitionBallName);
      out.push({
        key: captureKeyOf(snap.accountName, pet),
        account: owner,
        ...(catcher ? { catcher } : {}),
        petName: pet.name,
        speciesId: pet.gameId,
        occurredAt: pet.obtainedAt!,
        date: bj.date,
        time: bj.time,
        kind: '异色',
        ...(pet.isColorful && isPrismBall ? { prismColorful: true } : {}),
        nature: pet.nature || undefined,
        level: pet.acquisitionLevel,
        location: pet.acquisitionLocationName || undefined,
        sourceLabel: pet.sourceType || undefined,
        ballLabel: pet.acquisitionBallName || undefined,
        isPrismBall,
      });
    }
  }
  return out.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}

export function pickedEntryOf(candidate: WildShinyCandidate, id: string): RareManualEntry {
  return {
    id,
    account: candidate.account,
    petName: candidate.petName,
    speciesId: candidate.speciesId,
    occurredAt: candidate.occurredAt,
    linkedCaptureId: candidate.key,
    ...(candidate.catcher ? { catcher: candidate.catcher } : {}),
    kind: candidate.kind,
    ...(candidate.prismColorful ? { prismColorful: true } : {}),
    nature: candidate.nature,
    level: candidate.level,
    location: candidate.location,
    sourceLabel: candidate.sourceLabel,
    ballLabel: candidate.ballLabel,
  };
}

export function eventOfManualEntry(entry: RareManualEntry): RareEvent | null {
  const bj = beijingDateTime(entry.occurredAt);
  if (!bj) return null;
  return {
    id: entry.id,
    origin: entry.linkedCaptureId ? 'picked' : 'manual',
    account: entry.account,
    ...(entry.catcher ? { catcher: entry.catcher } : {}),
    occurredAt: entry.occurredAt,
    date: bj.date,
    time: bj.time,
    petName: entry.petName,
    speciesId: entry.speciesId,
    // 旧记录可能存过「异色+炫彩」：统一只显示「异色」，炫彩改为备注（棱镜球附带）
    kind: entry.kind === '炫彩' ? '炫彩' : '异色',
    ...((entry.prismColorful ?? ((entry.kind as string) === '异色+炫彩')) ? { prismColorful: true } : {}),
    ...(entry.colorfulStyle ? { colorfulStyle: entry.colorfulStyle } : {}),
    ...(entry.colorfulCardImage ? { colorfulCardImage: entry.colorfulCardImage } : {}),
    nature: entry.nature,
    level: entry.level,
    location: entry.location,
    sourceLabel: entry.sourceLabel,
    ballLabel: entry.ballLabel,
    note: entry.note,
  };
}

/** 自动 + 玩家添加，按时间升序；已勾选的捕获 ID 不再重复。 */
export function mergeRareEvents(
  snapshots: readonly AccountSnapshot[],
  entries: readonly RareManualEntry[],
): RareEvent[] {
  const events = autoRareEvents(snapshots);
  // 旧的手动勾选记录（linkedCaptureId）在快照里还能找到对应精灵时，补上物种头像 / 炫彩色卡
  const petByCapture = new Map<string, OwnedPet>();
  for (const snap of snapshots) {
    for (const pet of snap.pets ?? []) petByCapture.set(captureKeyOf(snap.accountName, pet), pet);
  }
  const seenCaptures = new Set<string>();
  for (const entry of entries) {
    if (entry.linkedCaptureId) {
      if (seenCaptures.has(entry.linkedCaptureId)) continue;
      seenCaptures.add(entry.linkedCaptureId);
    }
    const ev = eventOfManualEntry(entry);
    if (!ev) continue;
    const pet = entry.linkedCaptureId ? petByCapture.get(entry.linkedCaptureId) : undefined;
    if (pet) {
      if (ev.speciesId == null) ev.speciesId = pet.gameId;
      if (pet.isColorful && !ev.colorfulCardImage) {
        ev.colorfulStyle = ev.colorfulStyle ?? colorfulStyleOf(pet);
        ev.colorfulCardImage = pet.colorfulCardImage || undefined;
      }
    }
    events.push(ev);
  }
  return events.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
}

/** 手动日期 + 时间（北京时间）→ UTC ISO。时间缺省按 00:00:00。 */
export function beijingToIso(date: string, time = '00:00'): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const hhmm = /^\d{2}:\d{2}$/.test(time) ? time : '00:00';
  const parsed = Date.parse(`${date}T${hhmm}:00+08:00`);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}
