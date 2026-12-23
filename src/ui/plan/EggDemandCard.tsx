import '../theme/base-tokens.css';
import '../theme/portrait-card.css';
import { bodyMedalIconByLabel, voiceMedalIconByLabel, GREEN_NEST_ICON } from '../../domain/petIcons';
import type { EggDemand } from '../../shared/eggMatching';
import { PetAvatar } from '../PetAvatar';

export interface EggDemandCardProps {
  demand: EggDemand;
  name: string;
  ownerLabel?: string;
  statusLabel: string;
  onOpen: (demand: EggDemand) => void;
}

/**
 * 换蛋需求卡（2026-12-08 用户标注：与精灵背包竖屏卡**同款样式**）。
 *
 * 直接复用 `.pet-card-portrait` 及其内部几何（卡高 121、内边距 4、圆角 14、头像 58、
 * 名字 12、详情 10、底注 9），所以卡宽 / 卡高 / 元素位置和背包卡是同一份 CSS 算出来的，
 * 不另写一套。
 *
 * 头部通栏：左边空着（需求没有蛋组），右边第一行是绿窝 + 性格（绿窝硬要求在性格左侧），
 * 第二行是体型 / 声音奖牌——对应背包卡右侧的性别+性格 → 奖牌 → 稀有度。
 */
export function EggDemandCard({ demand, name, ownerLabel, statusLabel, onOpen }: EggDemandCardProps) {
  const bodyIcon = bodyMedalIconByLabel(demand.body);
  const voiceIcon = voiceMedalIconByLabel(demand.voice);
  const natures = demand.natures.join(' / ');
  // 2026-12-08 标注：卡面不再写「已收 x/y」
  const detail = ownerLabel ?? '';

  return (
    <button
      type="button"
      data-mat="egg"
      onClick={() => onOpen(demand)}
      className="pet-card-portrait text-left"
      data-gender="未知"
      data-demand-id={demand.id}
      aria-label={`${name} ${statusLabel}`}
      title={detail}
    >
      <header className="pc-head" data-testid="egg-demand-head">
        <div className="pc-left" />
        <div className="pc-right">
          <div className="pc-natureline">
            {demand.greenNest ? (
              <span className="pc-gender" title="绿窝">
                <img src={GREEN_NEST_ICON} alt="绿窝" className="pc-medal" />
              </span>
            ) : null}
            {natures ? (
              <span className="pc-nature" title={natures}>
                {natures}
              </span>
            ) : null}
          </div>

          {bodyIcon || voiceIcon ? (
            <span className="pc-medals">
              {bodyIcon ? <img className="pc-medal" src={bodyIcon} alt={demand.body} title={demand.body} /> : null}
              {voiceIcon ? <img className="pc-medal" src={voiceIcon} alt={demand.voice} title={demand.voice} /> : null}
            </span>
          ) : null}
        </div>
      </header>

      <div className="pc-avatar">
        <PetAvatar gameId={demand.eggGameId} name={name} size={58} />
      </div>

      <h3 className="pc-name" title={name}>
        <span className="pc-name-text">{name}</span>
      </h3>

      {detail ? (
        <div className="pc-detail">
          <span className="pc-detail-text">{detail}</span>
        </div>
      ) : null}

      <div className="pc-footer">
        <span className="pc-footer-inner">{statusLabel}</span>
      </div>
    </button>
  );
}
