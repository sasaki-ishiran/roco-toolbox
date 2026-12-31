export type EggGroupId = number; // 1=未发现，2~15 可孵蛋

export interface SpeciesEntry {
  key: string; // wiki 内部 id
  gameId: number; // 与备份的 speciesPetId 对应
  name: string;
  form?: string;
  /**
   * 游戏自己的写法，形如 `雪绒鸟_夏天的样子`（有形态时）；没有形态时就是物种名。
   * 由数据管线从蛋配置表取（`tools/data-pipeline/trim-catalog.mjs`），625 个物种里有 314 个能取到。
   * 显示名一律走 `speciesDisplayName()`，不要自己拼。
   */
  officialName?: string;
  /**
   * 这个形态「对应哪颗蛋」的物种 gameId（数据管线烘焙，2026-10-05）。
   * 一颗蛋只由一个物种产出（蛋名 = `{物种名}的蛋`），但很多形态没有以自己命名的蛋
   * （火神 ← 火花的蛋；古卷执政官 ← 书魔虫的蛋），它们的 `eggGameId` 都指向那颗蛋的物种。
   * 母本清单按它分组；`null` = 无蛋血脉（首领形态等），不进母本清单。
   */
  eggGameId?: number | null;
  /** 图鉴是否登记了异色形态（来自 data/pets.json 的 has_shiny；缺失时按未知处理）。 */
  hasShiny?: boolean;
  number: string;
  stage?: number;
  /** 首领进化（新版 wiki 用 `is_lord_evolution=true` 标记；旧数据曾写成 `form='首领形态'`）。 */
  isLordEvolution?: boolean;
  evolutionId?: string; // 形态级进化链
  eggGroups: EggGroupId[];
  /** 能否野外遇到（抓取建议用） */
  catchable?: boolean;
  /** 能否出公（抓取建议用） */
  maleCapable?: boolean;
  /** 成体体重的大小体型边界（kg），与 eggSize 的蛋重区分。 */
  bodySize?: { small: number; big: number };
  /**
   * 成体身高区间（米，2026-10-26）。用来算身高百分位：100% = 上限、0% = 下限。
   * 用户口径：两个 100% 身高能生大块头蛋、两个 0% 生小不点蛋；
   * **只参与「合格」判定，不改大块头 / 小不点奖牌**（奖牌仍按体重 98% / 2%）。
   */
  heightSize?: { min: number; max: number };
  /**
   * 蛋的重量区间（判定这枚蛋孵出来是不是大块头 / 小不点）。
   * 大块头 = 蛋重 >= hugeMin，小不点 = 蛋重 <= miniMax；
   * 换成百分位就是 (蛋重 - min) / (max - min)，hugeMin 约在 98%、miniMax 约在 2% 处。
   * 少部分物种没有这个数据（625 个物种里有 47 个缺）。
   */
  eggSize?: {
    min: number;
    miniMax: number;
    hugeMin: number;
    max: number;
  };
  /**
   * 种族值六围（推荐算法专项，2026-10-04 烘焙进图鉴）。兜底推荐性格用。
   * 625 个物种全覆盖。
   */
  stats?: { hp: number; atk: number; def: number; spa: number; spd: number; spe: number };
  /**
   * 性别比例（10 分制公母比，游戏数据烘焙，2026-10-05）。
   * 男女各占 0~10；5:5 是标准比。纯母 = male 0，公多母少 = male > female，母多公少 = female > male。
   * 覆盖度页「性别比例特殊物种」模式用它自动归类（只取 stage 1）。
   */
  genderRatio?: { male: number; female: number };
  /**
   * PVP 推荐性格 top2（B站 wiki 培养参考）。换蛋推荐时优先用它；
   * 没有（如 S4 新精灵未完虫）时走种族值兜底算法。
   */
  recommendedNatures?: string[];
  /**
   * 这颗蛋的推荐性格（只在基础形态上烘焙，2026-10-25）。
   *
   * 按**进化分支的最终形态**汇总 PVP 分布后挑：初始形态一致但有分支的精灵
   * （小灵面、书魔虫）不能只看基础形态自己的数据，否则会被低级玩法带偏。
   * 母本达标判定优先用它，没有才退回 `recommendedNatures` / 种族值兜底。
   */
  eggRecommendedNatures?: string[];
}

/** 一条进化经历（抓包精灵记录 field 70）：何时从哪个物种进化成哪个物种。 */
export interface PetEvolutionEvent {
  occurredAt?: string;
  fromPetName?: string;
  toPetName?: string;
}

/** 个体三维的一项：物攻 +8 等（2026-11-22 用户口径）。 */
export interface IndividualBonus {
  name: string;
  value: number;
}

export interface OwnedPet {
  gameId: number;
  name: string;
  form?: string; // 形态，由图鉴侧 SpeciesEntry.form 关联得到（抓包条目无此字段）
  /**
   * 抓包里的唯一实例编号（形如 capture_<账号>_<序号>）。
   * 用来精确判断「这次新抓了哪些」，所以解析时必须保留；老备份里可能没有。
   */
  captureId?: string;
  gender: '公' | '母' | '未知';
  nature: string;
  /** 分贝；远程住户缺声音时为 null（不伪造 0dB），本机快照始终有数字。 */
  voiceDb: number | null;
  medalBody: string; // '大块头' | '小不点' | ''
  weightPercent?: number; // 体重在该物种内的百分位（0~100），判断"到底有多大"
  /**
   * 身高在该物种内的百分位（0~100，2026-10-26）。
   * 100% 视同「能生大块头蛋」、0% 视同「能生小不点蛋」——**只用于合格判定**，
   * 奖牌（medalBody）仍只看体重。老抓包没有身高字段时为空，判定退回原口径。
   */
  heightPercent?: number;
  /**
   * 个体三维（2026-11-22）：最多三项「物攻+8 / 生命+9 / 速度+10」。
   * 只在新抓包里有；老备份没有这一项，卡片上留空。
   */
  individualBonuses?: IndividualBonus[];
  /**
   * 三维的原始协议字段（2026-11-24）：**只保留 `bytes["14"]` 的 hex**。
   * 采集器导出的 `rawFields` 全量协议记录（int / 其它 bytes / source / occurrences）
   * 不进快照——精灵数量 × 字段数太大；领域层只需要 field 14。
   * 留着的作用：以后解码规则改进还能重新解，跨版本合并时也不会被旧客户端抹掉。
   */
  rawFields?: { bytes?: { '14'?: string[] } };
  /**
   * 「共同冒险的经历」（2026-12-26）：
   * 获得时间 / 来源 / 获得时等级 / 地点 / 进化经历，全部来自抓包精灵记录（field 32/67/41/58/70），
   * 与游戏内精灵详情页「共同冒险的经历」逐只对照过。老备份没有这些字段，一律可选。
   */
  obtainedAt?: string;
  sourceType?: string;
  sourceTypeId?: number;
  acquisitionLevel?: number;
  acquisitionLocationName?: string;
  acquisitionBallName?: string;
  /** 野外捕捉时是否有别的玩家一起（field 45 的 bit32；2026-12-26 由「和石岚于圣羽祭台」样本推断） */
  coCaptured?: boolean;
  /** 他人世界捕捉时，这只刷新所在世界的主人（field 68 / field 90；如千度月在哈基米世界抓的帽兜娃娃 → "哈基米"） */
  worldOwnerName?: string;
  worldOwnerGameId?: number;
  /** 共同冒险搭档（field 90 的对方玩家：他人世界=世界主人；自己世界=同行玩家） */
  partnerName?: string;
  partnerGameId?: number;
  evolutionEvents?: PetEvolutionEvent[];
  /** 特长（2026-12-28）：抓包 field 82；id > 1 才有，如 402=同乘 / 401=疾行 / 101=奇袭 */
  specialityId?: number;
  specialityText?: string;
  isShiny: boolean;
  /** 炫彩（2026-10-05 直接从导入内容读取：备份 JSON 里同为平铺字段 isColorful，采集器导出就有） */
  isColorful?: boolean;
  /** 炫彩色卡（2026-12-27）：来自 colorfulProtocol 解码（field mutationType/packedValue → 样式/编号/配色/色卡图） */
  colorfulParticle?: string;
  colorfulColorNo?: string;
  colorfulColor?: string;
  colorfulCardKey?: string;
  colorfulCardImage?: string;
  account: string;
  boxGroup?: string; // 如「盒子01」
  boxNumber?: number; // 盒子序号
  slotOrder?: number; // 盒子内位置
}

export interface PlannerSettings {
  targetGroupIds: number[];
  targetNaturesByGroup: Record<number, number[]>;
  naturesPerGroup: number;
  selectedAccounts: string[];
}

export interface HomePosition {
  x: number;
  y: number;
  z: number;
}

export interface HomeNest {
  furnitureGuid: string;
  configId: number;
  nestType: 'ordinary' | 'academy' | null;
  nestName: string;
  residentIds: string[];
  roomId?: number;
  roomName?: string;
  position?: HomePosition;
}

export interface HomeResident {
  instanceId: string;
  baseId: string;
  confId?: number;
  furnitureGuid: string;
  actorId: string;
  name: string;
  nature?: string;
  gender?: OwnedPet['gender'];
  position?: HomePosition;
  nest?: {
    furnitureGuid: string;
    configId: number;
    nestType: 'ordinary' | 'academy' | null;
    nestName: string;
    roomId?: number;
    roomName?: string;
    position?: HomePosition;
  } | null;
}

export interface HomeEgg {
  actorId: string;
  furnitureGuid: string;
  npcConfigId?: number | null;
}

export interface HomePair {
  femaleActorId: string;
  maleActorIds: string[];
}

/**
 * 家园快照（来自抓包的 TCP/8195 场景数据，不是实时查询）。
 *
 * 只保留当前家园需要的：住户、小窝、游戏给出的实际配对、地上的蛋。
 * 坐标是游戏世界坐标，本版不做摆位图，只用于「哪个窝/哪一层」展示。
 */
export interface HomeSnapshot {
  schemaVersion: 1;
  gameId: string;
  capturedAt: string;
  homeLevel?: number | null;
  roomLevel?: number | null;
  residents: HomeResident[];
  nests: HomeNest[];
  layEggCouples: HomePair[];
  sceneEggs: HomeEgg[];
  couplesStale: boolean;
  snapshotKind?: 'full' | 'delta';
  /** 来源：本机抓包快照没有该字段；rc 上报/巡查合并进来时写来源，页面显示准确采集时间与来源。 */
  source?: 'capture' | 'rc-ingest' | 'patrol';
}
