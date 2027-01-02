import { invokeOrThrow, RocoBridgeError } from '../shared/rustBridge.js';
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

// Keep the host's Date.parse semantics, including timezone-less local input.
// Rust owns the timezone offset, calendar boundaries and event eligibility.
function projectPet(pet: OwnedPet) {
  const { gameId, name, captureId, obtainedAt, sourceType, sourceTypeId, worldOwnerName,
    isColorful, isShiny, colorfulParticle, colorfulColorNo, colorfulColor, colorfulCardImage,
    acquisitionLevel, acquisitionLocationName, acquisitionBallName, nature } = pet;
  return { gameId, name, captureId, obtainedAt, sourceType, sourceTypeId, worldOwnerName,
    isColorful, isShiny, colorfulParticle, colorfulColorNo, colorfulColor, colorfulCardImage,
    acquisitionLevel, acquisitionLocationName, acquisitionBallName, nature, epochMs: Date.parse(obtainedAt ?? '') };
}

function projectSnapshots(snapshots: readonly AccountSnapshot[]) {
  return snapshots.map(({ accountName, pets }) => ({ accountName, pets: (pets ?? []).map(projectPet) }));
}

function projectEntry(entry: RareManualEntry) {
  return { ...entry, epochMs: Date.parse(entry.occurredAt) };
}

type Source = Pick<OwnedPet, 'sourceType' | 'sourceTypeId'>;
type Style = Pick<OwnedPet, 'colorfulParticle' | 'colorfulColorNo' | 'colorfulColor'>;
type Clock = { date: string; time: string };
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function dated(value: unknown): value is Clock {
  return record(value) && typeof value.date === 'string' && typeof value.time === 'string';
}

function eventResult(op: string, value: unknown): RareEvent | null {
  if (value === null || (dated(value) && 'id' in value)) return value as RareEvent | null;
  throw new RocoBridgeError(op, 'invalid-result');
}

export function beijingDateTime(iso: string): Clock | null {
  const value = invokeOrThrow('beijingDateTime', [Date.parse(iso)]);
  if (value === null || dated(value)) return value;
  throw new RocoBridgeError('beijingDateTime', 'invalid-result');
}

export function isOtherWorldWild(pet: Source): boolean {
  const value = invokeOrThrow('isOtherWorldWild', [pet]);
  if (typeof value === 'boolean') return value;
  throw new RocoBridgeError('isOtherWorldWild', 'invalid-result');
}

export function worldAccountOf(catcherAccount: string, pet: Source & Pick<OwnedPet, 'worldOwnerName'>): { account: string; catcher?: string } {
  const value = invokeOrThrow('worldAccountOf', [catcherAccount, pet]);
  if (record(value) && typeof value.account === 'string') return value as { account: string; catcher?: string };
  throw new RocoBridgeError('worldAccountOf', 'invalid-result');
}

export function isWildSource(pet: Source): boolean {
  const value = invokeOrThrow('isWildSource', [pet]);
  if (typeof value === 'boolean') return value;
  throw new RocoBridgeError('isWildSource', 'invalid-result');
}

export function isPrismBallName(name: string | undefined): boolean {
  const value = invokeOrThrow('isPrismBallName', [name]);
  if (typeof value === 'boolean') return value;
  throw new RocoBridgeError('isPrismBallName', 'invalid-result');
}

export function isAutoRarePet(pet: OwnedPet): boolean {
  const value = invokeOrThrow('isAutoRarePet', [projectPet(pet)]);
  if (typeof value === 'boolean') return value;
  throw new RocoBridgeError('isAutoRarePet', 'invalid-result');
}

export function colorfulStyleOf(pet: Style): string | undefined {
  const value = invokeOrThrow('colorfulStyleOf', [pet]);
  if (value === null) return undefined;
  if (typeof value === 'string') return value;
  throw new RocoBridgeError('colorfulStyleOf', 'invalid-result');
}

export function autoRareEventOf(account: string, pet: OwnedPet): RareEvent | null {
  return eventResult('autoRareEventOf', invokeOrThrow('autoRareEventOf', [account, projectPet(pet)]));
}

export function autoRareEvents(snapshots: readonly AccountSnapshot[]): RareEvent[] {
  const value = invokeOrThrow('autoRareEvents', [projectSnapshots(snapshots)]);
  if (Array.isArray(value) && value.every(dated)) return value as RareEvent[];
  throw new RocoBridgeError('autoRareEvents', 'invalid-result');
}

export function listWildShinyCandidates(snapshots: readonly AccountSnapshot[]): WildShinyCandidate[] {
  const value = invokeOrThrow('listWildShinyCandidates', [projectSnapshots(snapshots)]);
  if (Array.isArray(value) && value.every(dated)) return value as WildShinyCandidate[];
  throw new RocoBridgeError('listWildShinyCandidates', 'invalid-result');
}

export function pickedEntryOf(candidate: WildShinyCandidate, id: string): RareManualEntry {
  const value = invokeOrThrow('pickedEntryOf', [candidate, id]);
  if (record(value) && value.id === id) return value as unknown as RareManualEntry;
  throw new RocoBridgeError('pickedEntryOf', 'invalid-result');
}

export function eventOfManualEntry(entry: RareManualEntry): RareEvent | null {
  return eventResult('eventOfManualEntry', invokeOrThrow('eventOfManualEntry', [projectEntry(entry)]));
}

export function mergeRareEvents(snapshots: readonly AccountSnapshot[], entries: readonly RareManualEntry[]): RareEvent[] {
  const value = invokeOrThrow('mergeRareEvents', [projectSnapshots(snapshots), entries.map(projectEntry)]);
  if (Array.isArray(value) && value.every(dated)) return value as RareEvent[];
  throw new RocoBridgeError('mergeRareEvents', 'invalid-result');
}

export function beijingToIso(date: string, time = '00:00'): string | null {
  const value = invokeOrThrow('beijingToIso', [date, time]);
  if (value === null || typeof value === 'string') return value;
  throw new RocoBridgeError('beijingToIso', 'invalid-result');
}
