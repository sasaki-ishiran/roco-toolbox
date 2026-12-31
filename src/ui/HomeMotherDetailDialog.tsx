import { useEffect, useMemo } from 'react';
import { useBackStackEntry } from './historyBackStack';
import { useLockBodyScroll } from './primitives/useLockBodyScroll';
import { species } from '../data/catalog';
import { pendingMothersForStuds } from '../domain/pendingMothers';
import { speciesDisplayName } from '../domain/speciesName';
import type { OwnedPet } from '../domain/types';
import { breedingBodyGradeOf } from '../shared/bodySize.js';
import type { HomePairNode } from './HomePairDiagram';
import {
  missingPetsOfPair,
  NatureChips,
  natureOf,
  pairNaturesOf,
  petCardOf,
  voiceOfPair,
} from './HomePairPets';
import { PairingPetCard, type PairCardPet } from './NestPlanCard';

/**
 * 家园 · 母本详情悬浮窗（2026-12-05 用户口径）。
 *
 * - 上方：实际配窝卡片（母本 + 她的种公），家园同款；
 * - 下方：待补母本 —— 当前号 → 别的号：当前号手上已有的母本，传给缺这颗蛋的号；
 *   · 子代**至少能拿到一个推荐性格**才列（母本不需要和公同性格）；
 *   · 不得是配窝卡上的同一只精灵；
 *   · 卡上方只写推荐性格的概率，卡下不写目标号（目标只在标题写一次）；按概率降序。
 */
const speciesByGameId = new Map(species.map((entry) => [entry.gameId, entry]));

/** 该蛋的推荐性格（蛋推荐优先，退回 PVP 推荐） */
function recommendedNaturesOfEgg(eggGameId: number): readonly string[] {
  const egg = speciesByGameId.get(eggGameId);
  if (!egg) return [];
  if (egg.eggRecommendedNatures && egg.eggRecommendedNatures.length > 0) {
    return egg.eggRecommendedNatures;
  }
  return egg.recommendedNatures ?? [];
}

/** 真实母本个体 → 家园同款精灵卡的数据 */
function ownCardOf(pet: OwnedPet, key: string): PairCardPet {
  return {
    key,
    gameId: pet.gameId,
    name: speciesDisplayName(speciesByGameId.get(pet.gameId), pet.name),
    fullName: pet.name,
    gender: '母',
    nature: pet.nature,
    voiceDb: pet.voiceDb,
    medalBody: pet.medalBody,
    heightPercent: pet.heightPercent,
    weightPercent: pet.weightPercent,
    individualBonuses: pet.individualBonuses,
    isShiny: pet.isShiny === true,
    box: '',
  };
}

/** 真实母本个体包成家园节点：卡上方要用她 × 种公算子代概率性格 */
function pendingNodeOf(pet: OwnedPet): HomePairNode {
  return {
    actorId: `pending-${pet.account}-${pet.captureId ?? pet.name}`,
    name: pet.name,
    gender: '母',
    academy: false,
    missing: false,
    nature: pet.nature,
    pet,
  };
}

export interface HomeMotherDetailDialogProps {
  mother: HomePairNode;
  partners: readonly HomePairNode[];
  /** **当前号**背包（母本来源） */
  currentPets: readonly OwnedPet[];
  /** **全账号**背包（判断别的号缺什么） */
  allPets: readonly OwnedPet[];
  /** 当前号名字（「我这边」，也是待补母本的来源） */
  currentAccount: string;
  onClose: () => void;
}

export function HomeMotherDetailDialog({
  mother,
  partners,
  currentPets,
  allPets,
  currentAccount,
  onClose,
}: HomeMotherDetailDialogProps) {
  useLockBodyScroll(true);
  useBackStackEntry(true, onClose, 'home-mother-detail');
  // 手机没有键盘，桌面 / 网页端用 Esc 关
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const missing = missingPetsOfPair(mother, partners);
  /** 当前配窝卡的子代水平（卡头 dB）：待补母本的子代要达得到 */
  const targetVoiceDb = missing.length === 0 ? voiceOfPair(mother, partners) : null;
  /** 当前母本的体型档：待补母本的子代体型要同档（身高 100% / 0% 等效） */
  const targetBody = mother.pet ? breedingBodyGradeOf(mother.pet) : '';
  const studVoiceDbs = partners.map((partner) => partner.pet?.voiceDb ?? null);

  const pending = useMemo(
    () =>
      pendingMothersForStuds({
        studGameIds: partners.map(
          (partner) => partner.pet?.gameId ?? (partner.baseId ? Number(partner.baseId) : null),
        ),
        studVoiceDbs,
        studNatures: partners.map((partner) => natureOf(partner) || null),
        targetVoiceDb,
        targetBody,
        currentAccount,
        currentPets,
        allPets,
        speciesByGameId,
      }),
    [partners, currentPets, allPets, targetVoiceDb, targetBody, currentAccount],
  );

  /** 收尾条件：子代至少一个推荐性格 + 不是配窝卡上同一只精灵 */
  const pendingFiltered = useMemo(() => {
    const cardCaptureIds = new Set(
      [mother, ...partners]
        .map((node) => node.pet?.captureId)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    );
    return pending.filter((item) => {
      if (item.pet.captureId && cardCaptureIds.has(item.pet.captureId)) return false;
      const eggGameId = speciesByGameId.get(item.pet.gameId)?.eggGameId;
      const recommended = eggGameId != null ? recommendedNaturesOfEgg(eggGameId) : [];
      if (recommended.length === 0) return true;
      return pairNaturesOf(pendingNodeOf(item.pet), partners).some((nature) =>
        recommended.includes(nature.nature),
      );
    });
  }, [pending, mother, partners]);

  /** 按子代拿到推荐性格的概率从高到低排（学院 100% > 同性格 60% > 单方 30%） */
  const pendingSorted = useMemo(
    () =>
      [...pendingFiltered]
        .map((item) => ({
          item,
          chance: Math.max(
            0,
            ...pairNaturesOf(pendingNodeOf(item.pet), partners).map((nature) => nature.chance),
          ),
        }))
        .sort((a, b) => b.chance - a.chance)
        .map((entry) => entry.item),
    [pendingFiltered, partners],
  );

  /** 子代概率只写推荐性格 */
  const pairNaturesOfPending = (pet: OwnedPet) => {
    const eggGameId = speciesByGameId.get(pet.gameId)?.eggGameId;
    const recommended = eggGameId != null ? recommendedNaturesOfEgg(eggGameId) : [];
    return pairNaturesOf(pendingNodeOf(pet), partners).filter(
      (item) => recommended.length === 0 || recommended.includes(item.nature),
    );
  };

  const voiceDb = targetVoiceDb;
  /** 所有待传递目标号 */
  const targetNames = [...new Set(pendingFiltered.flatMap((item) => item.targets))].join('、');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3.5"
      data-testid="home-mother-dialog-layer"
    >
      <button
        type="button"
        className="roco-modal-scrim absolute inset-0 bg-[var(--color-scrim)]"
        aria-label="关闭悬浮窗"
        onClick={onClose}
        data-testid="home-mother-dialog-backdrop"
      />
      <section
        role="dialog"
        aria-modal="true"
        aria-label="配窝卡片"
        className="relative flex max-h-[62%] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[color:var(--color-hero-line)] bg-white"
        style={{ boxShadow: 'var(--shadow-sheet)' }}
        data-testid="home-mother-dialog"
      >
        <div
          className="relative flex h-9 shrink-0 items-center justify-between border-b border-[color:var(--color-hero-line)]"
          data-testid="home-mother-dialog-head"
        >
          <h2 className="pl-3 text-sm font-bold text-slate-700" data-testid="home-mother-dialog-title">
            配窝卡片
          </h2>
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-[2px] bg-[var(--color-sheet-rule)]" />
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            data-testid="home-mother-dialog-close"
            className="mr-2 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[color:var(--color-hero-line)] bg-transparent text-sm text-[color:var(--color-hero-sub)]"
          >
            ×
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-3 pt-3">
          {/* 上方：实际配窝卡片（母本 + 她的种公）；卡头只占母本列，两张卡同一行起，顶边对齐 */}
          <div className="grid grid-cols-2 items-start gap-1" data-testid="home-mother-dialog-pair">
            {missing.length === 0 ? (
              <div
                className="col-start-1 row-start-1 flex min-h-4 flex-wrap items-center gap-1"
                data-testid="home-pair-head"
              >
                <NatureChips natures={pairNaturesOf(mother, partners)} />
                {voiceDb !== null ? (
                  <span className="text-[10px] leading-none text-slate-500">{voiceDb}dB</span>
                ) : null}
              </div>
            ) : (
              <div className="col-start-1 row-start-1 flex min-h-4 flex-wrap items-center gap-1">
                {mother.hint ? (
                  <span
                    className="text-[10px] leading-none text-slate-400"
                    data-testid="home-pair-pet-hint"
                  >
                    {mother.hint}
                  </span>
                ) : null}
              </div>
            )}
            <div className="col-start-1 row-start-2 flex min-w-0 flex-col gap-1">
              <PairingPetCard
                pet={petCardOf(mother)}
                collectedGroupIds={new Set()}
                academy={mother.academy}
                home
              />
            </div>
            <div className="col-start-2 row-start-2 flex min-w-0 flex-col gap-1">
              {partners.map((male) => (
                <PairingPetCard
                  key={male.actorId}
                  pet={petCardOf(male)}
                  collectedGroupIds={new Set()}
                  academy={male.academy}
                  home
                />
              ))}
            </div>
          </div>

          {/* 下方：待补母本（当前号能传给别的号的真实母本） */}
          <section className="mt-3" data-testid="home-mother-dialog-pending">
            <div className="flex flex-wrap items-baseline gap-2">
              <h3 className="text-xs font-bold text-slate-700">待补母本</h3>
              {targetNames ? (
                <span
                  className="min-w-0 truncate text-[10px] leading-3 font-medium text-slate-500"
                  data-testid="home-mother-pending-target"
                >
                  传递 → {targetNames}
                </span>
              ) : null}
            </div>
            {pendingSorted.length === 0 ? (
              <p className="mt-1 text-[11px] text-slate-400" data-testid="home-mother-pending-empty">
                没有待补母本
              </p>
            ) : (
              <div className="mt-1 grid grid-cols-2 gap-1">
                {pendingSorted.map((item) => (
                  <div
                    key={`${item.pet.account}-${item.eggGameId}-${item.pet.name}`}
                    className="flex min-w-0 flex-col gap-0.5"
                    data-testid="home-mother-pending-card"
                  >
                    {/* 卡上方：子代概率性格（只写推荐性格） */}
                    <div className="flex min-h-4 items-center gap-1 overflow-hidden">
                      <NatureChips natures={pairNaturesOfPending(item.pet)} />
                    </div>
                    <PairingPetCard
                      pet={ownCardOf(item.pet, `${item.pet.account}-${item.eggGameId}`)}
                      collectedGroupIds={new Set()}
                      home
                    />
                    {/* 卡下：这颗母本具体传给哪些号 */}
                    <span
                      className="truncate text-[9px] leading-3 text-slate-400"
                      data-testid="home-mother-pending-targets"
                    >
                      → {item.targets.join('、')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </section>
    </div>
  );
}
