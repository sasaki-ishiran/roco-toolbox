import type { OwnedPet, SpeciesEntry } from '../domain/types';
import { heightMetersOf, weightKgOf } from '../domain/petFilters';
import { petBodyMedalIcon, petVoiceMedalIcon, voiceMedalName } from '../domain/petIcons';
import { speciesDisplayName } from '../domain/speciesName';
import { boxNumberFromPet, formatBoxPosition } from './boxPosition';
import { formatPercent } from './formatPercent';
import { GenderMark } from './GenderMark';
import { PetAvatar } from './PetAvatar';
import { getMyPetsSizeUnit } from './myPetsFilterStore';

/**
 * 精灵背包横屏卡：复用仿真背包「展开态」标准信息卡（.sim-std-card）的样式。
 *
 * - 结构 / 配色 / 圆角 / 底衬与仿真背包展开态标准卡一致（同样用 sim-std-* 类）；
 * - 字号与图标尺寸改成 cqw（跟卡宽等比，clamp 上下限与仿真背包卡一致）；
 * - 卡片底部加账号名 + 盒位（N盒N行N列，盒外精灵走兜底）。
 *
 * 仅用于横屏；竖屏四列与竖屏三列继续使用原来的 PetCardPortrait / PetCard。
 */
export interface PetCardStdProps {
  pet: OwnedPet;
  species: SpeciesEntry | undefined;
  eggGroupNames: Record<number, string>;
  /** 旧口径的「编号 / 蛋组」开关；传了 labelUnit 时以 labelUnit 为准 */
  showEggGroups?: boolean;
  labelUnit?: 'number' | 'eggGroup';
}

export function PetCardStd({
  pet,
  species,
  eggGroupNames,
  showEggGroups = false,
  labelUnit,
}: PetCardStdProps) {
  const displayName = speciesDisplayName(species, pet.name) || '未知精灵';
  const avatarGameId = species?.gameId ?? pet.gameId;
  const nature = pet.nature || '未知';
  const number = species?.number;

  const eggGroups = (species?.eggGroups ?? [])
    .filter((group) => group >= 2 && group <= 15)
    .map((group) => eggGroupNames[group] ?? `蛋组${group}`);

  /** 编号 / 蛋组：沿用横屏「labelUnit / showEggGroups」口径 */
  const showNumber = labelUnit ? labelUnit === 'number' : showEggGroups;
  const showGroups = labelUnit ? labelUnit === 'eggGroup' : showEggGroups;

  const bodyIcon = petBodyMedalIcon(pet.medalBody, pet.weightPercent);
  const voiceIcon = petVoiceMedalIcon(pet.voiceDb);
  const voiceName = voiceMedalName(pet.voiceDb);
  const dbText =
    typeof pet.voiceDb === 'number' && Number.isFinite(pet.voiceDb) ? `${pet.voiceDb}dB` : '—dB';
  const hasMedal = Boolean(bodyIcon || voiceIcon);

  // 成长数据：百分比 / 数值与「身高·体重」选择跟精灵背包筛选头部同一份设置
  const sizeValue = getMyPetsSizeUnit() === 'value';
  const meters = heightMetersOf(species?.heightSize, pet.heightPercent);
  const kilograms = weightKgOf(species?.bodySize, pet.weightPercent);
  const heightText =
    sizeValue && meters !== null ? `${meters.toFixed(2)}m` : formatPercent(pet.heightPercent);
  const weightText =
    sizeValue && kilograms !== null ? `${kilograms.toFixed(1)}kg` : formatPercent(pet.weightPercent);
  const detailsText = `高${heightText} · 重${weightText}`;

  // 底部：账号名 + 盒位（N盒N行N列；盒外精灵 / 越界安全兜底）
  const accountLine = pet.account ?? '—';
  /** 老数据 / 无盒位信息的精灵没有底部盒位，保持旧口径只写账号名（不凭空写盒外精灵） */
  const hasBoxInfo = Boolean(pet.boxGroup) || pet.boxNumber != null;
  const boxLine = hasBoxInfo
    ? formatBoxPosition(boxNumberFromPet(pet), pet.slotOrder)
    : '';
  const position = boxLine ? `${accountLine}·${boxLine}` : accountLine;

  const genderTone =
    pet.gender === '母'
      ? 'sim-card-female'
      : pet.gender === '公'
        ? 'sim-card-male'
        : 'sim-card-unknown';

  return (
    <article
      className={`sim-std-card pet-card-std ${genderTone}${hasMedal ? '' : ' sim-std-no-medal'}`}
      data-testid="pet-card-std"
      title={`${displayName} · ${position}`}
      aria-label={`${displayName}，${pet.gender}，性格${nature}，声音${dbText}，${detailsText}`}
    >
      <span className="sim-std-top">
        <span className="sim-std-avatar">
          <PetAvatar
            gameId={avatarGameId}
            name={displayName}
            shiny={Boolean(pet.isShiny)}
            size={48}
          />
        </span>
        <span className="sim-std-right">
          {showNumber && number ? (
            <span className="sim-std-no" data-testid="pet-card-number">
              No.{number}
            </span>
          ) : null}
          {showGroups && eggGroups.length > 0 ? (
            <span className="sim-std-eggs" data-testid="pet-card-egg-groups">
              {eggGroups.map((group) => (
                <span key={group} className="pc-egg" title={group}>
                  {group}
                </span>
              ))}
            </span>
          ) : null}
          <span className="sim-std-nature" data-testid="pet-card-gender">
            <GenderMark gender={pet.gender} />
            <span className="sim-std-nature-text" title={nature}>
              {nature}
            </span>
          </span>
          <span className="sim-std-medals" data-testid="pet-card-medals">
            {bodyIcon ? <img src={bodyIcon} alt={pet.medalBody ?? ''} title={pet.medalBody ?? ''} /> : null}
            {voiceIcon ? (
              <img src={voiceIcon} alt={voiceName ?? ''} title={voiceName ?? ''} />
            ) : null}
          </span>
          <span className="sim-std-db" data-testid="pet-card-voice" title={`声音 ${pet.voiceDb}dB`}>
            {dbText}
          </span>
        </span>
      </span>
      <span className="sim-std-name" title={displayName} data-testid="pet-card-name">
        {displayName}
      </span>
      <span className="sim-std-details" data-testid="pet-card-sizes">
        {detailsText}
      </span>
      <span className="sim-std-owner" data-testid="pet-card-position" title={position}>
        <span className="sim-std-account">{accountLine}</span>
        {boxLine ? <span className="sim-std-box">{boxLine}</span> : null}
      </span>
    </article>
  );
}
