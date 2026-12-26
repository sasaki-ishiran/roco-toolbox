import './theme/base-tokens.css';
import './theme/portrait-card.css';
import { useLayoutEffect, useRef } from 'react';
import { scheduleCardNameFit } from './fitCardName';
import { GenderMark } from './GenderMark';
import { PetAvatar } from './PetAvatar';
import { compactPetName } from './petNameLabel';

export interface PetCardPortraitProps {
  /** 完整显示名；卡面用 compactPetName 精简，title 保留完整名。 */
  name: string;
  gender: '公' | '母' | '未知';
  avatarGameId: number | null | undefined;
  isShiny: boolean;
  eggGroups: readonly string[];
  labelUnit?: 'number' | 'eggGroup';
  number?: string;
  showEggGroups?: boolean;
  nature?: string | null;
  bodyIcon?: string | null;
  bodyName?: string | null;
  voiceIcon?: string | null;
  voiceName?: string | null;
  voiceDb?: number | null;
  raritySrc?: string | null;
  rarityName?: string | null;
  detailText: string;
  /** 详情行 testid；待标注父母卡用 pending-stat-line（默认 pet-card-sizes 不变）。 */
  detailTestId?: string;
  accountLine: string;
  boxLine: string;
  position: string;
}

/**
 * 竖屏精灵背包卡（2026-11-27 用户 JSON / 卡片编辑器定稿）。
 *
 * 几何（390 宽四列，卡宽 86.5）：卡高 121、圆角 14、内边距 4、描边 1；
 * 头像 58（垂直居中 @10，2026-12-02 由 64 缩小）、名字 12、成长数据 10、底注 9；没有图鉴号。
 * 头部通栏：左边蛋组 + 声音（声音在蛋组下方），右边性别 + 性格 + 奖牌 + 稀有度；
 * 声音 / 稀有度只加性别底色、不加边框，奖牌上方和性格与性别之间都不留空位。
 * 成长数据只显示一个（默认体重），详情行 12px、名字 15px，避免 CJK 裁字头。
 */
export function PetCardPortrait({
  name,
  gender,
  avatarGameId,
  isShiny,
  eggGroups,
  labelUnit,
  number,
  showEggGroups,
  nature,
  bodyIcon,
  bodyName,
  voiceIcon,
  voiceName,
  voiceDb,
  raritySrc,
  rarityName,
  detailText,
  detailTestId,
  accountLine,
  boxLine,
  position,
}: PetCardPortraitProps) {
  const compactName = compactPetName(name);
  const nameRef = useRef<HTMLHeadingElement | null>(null);
  const nameTextRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const heading = nameRef.current;
    const text = nameTextRef.current;
    if (!heading || !text) return;
    return scheduleCardNameFit({
      heading,
      text,
      base: 12,
      min: 9,
      baseFromHeading: true,
      minRatio: 0.75,
    });
  }, [name]);

  const showNumber = labelUnit === 'number' && showEggGroups !== true;
  const showGroups = showEggGroups === true || labelUnit === 'eggGroup';

  return (
    <article
      className="pet-card-portrait"
      data-gender={gender}
      data-testid="pet-card"
      aria-label={name}
    >
      <header className="pc-head" data-testid="pet-card-header">
        <div className="pc-left">
          {showNumber && number ? (
            <span className="pc-eggs" data-testid="pet-card-number">No.{number}</span>
          ) : showGroups && eggGroups.length > 0 ? (
            <span className="pc-eggs" data-testid="pet-card-egg-groups">
              {eggGroups.map((group) => (
                <span key={group} className="pc-egg" title={group}>
                  {group}
                </span>
              ))}
            </span>
          ) : null}
          {voiceDb != null ? (
            <span
              className="pc-voice"
              data-testid="pet-card-voice"
              title={`声音 ${voiceDb}dB`}
            >
              {voiceDb}dB
            </span>
          ) : null}
        </div>

        <div className="pc-right">
          <div className="pc-natureline">
            <span className="pc-gender" data-testid="pet-card-gender">
              <GenderMark gender={gender} />
            </span>
            {nature ? (
              <span className="pc-nature" data-testid="pet-card-natures" title={nature}>
                {nature}
              </span>
            ) : null}
          </div>

          {bodyIcon || voiceIcon ? (
            <span className="pc-medals" data-testid="pet-card-medals">
              {bodyIcon ? (
                <img
                  className="pc-medal"
                  src={bodyIcon}
                  alt={bodyName ?? ''}
                  title={bodyName ?? ''}
                />
              ) : null}
              {voiceIcon ? (
                <img
                  className="pc-medal"
                  src={voiceIcon}
                  alt={voiceName ?? ''}
                  title={voiceName ?? ''}
                />
              ) : null}
            </span>
          ) : null}

          {raritySrc ? (
            <span className="pc-rarity" data-testid="pet-card-rarity" title={rarityName ?? ''}>
              <img src={raritySrc} alt={rarityName ?? ''} />
            </span>
          ) : null}
        </div>
      </header>

      <div className="pc-avatar" data-testid="pet-card-avatar">
        <PetAvatar
          gameId={avatarGameId}
          name={name}
          shiny={isShiny}
          size={58}
        />
      </div>

      <h3 ref={nameRef} className="pc-name" title={name}>
        <span ref={nameTextRef} className="pc-name-text" data-testid="pet-card-name">
          {compactName}
        </span>
      </h3>

      <div className="pc-detail" data-testid="pet-card-details-row">
        <span className="pc-detail-text" data-testid={detailTestId ?? 'pet-card-sizes'}>
          {detailText}
        </span>
      </div>

      <div className="pc-footer" data-testid="pet-card-footer">
        <span className="pc-footer-inner" data-testid="pet-card-position" title={position}>
          <span className="pc-acc">{accountLine}</span>
          {boxLine ? <span className="pc-box">{boxLine}</span> : null}
        </span>
      </div>
    </article>
  );
}
