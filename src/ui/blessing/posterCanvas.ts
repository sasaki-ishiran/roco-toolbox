import qrImageUrl from '../../assets/blessing-group-qr.jpg';
import { formatBlessingBonuses } from '../../domain/blessing';
import { petAvatarUrl } from '../../domain/petAvatar';
import { posterDateLabel, posterTotals, type PosterAccountGroup, type PosterPet } from './poster';

/**
 * 把「可赐福精灵」画成一张 PNG（2026-12-31，双列版）。
 *
 * - 逻辑宽度 750，按 2 倍像素渲染（实际输出 1500 宽），手机长按/点开都清晰；
 * - 每个分组（异色精灵 / 原色精灵）内精灵卡按 **双列** 排布（每行 2 只），卡片更小、不留大块空白；
 * - 头像走官方 CDN（带 Access-Control-Allow-Origin: *，先 crossOrigin=anonymous 加载，失败退回首字占位）；
 * - 排版：1. 账号（UID）→ 异色精灵组 → 原色精灵组 → 双列精灵卡（头像 + 名字 + 性格 / 三维 / 特长）；一个账号展示完再切下一个账号；
 * - 图片底部固定附带「小布助手换蛋群」QQ 群二维码（群号 1124313894）。
 */

const WIDTH = 750;
const SCALE = 2;
const PAD = 36;
const CONTENT_W = WIDTH - PAD * 2;
const COL_GAP = 12;
const CARD_W = (CONTENT_W - COL_GAP) / 2;
const CARD_H = 102;
const CARD_GAP = 12;
const AVATAR = 54;
const GROUP_HEADER_H = 62;
const SECTION_HEADER_H = 44;
const GROUP_GAP = 24;
/** 底部群二维码区块：白卡 + 二维码 + 群名 / 群号 */
const QR_BLOCK_H = 198;
const QR_SIZE = 158;
const GROUP_QR_TITLE = '小布助手换蛋群';
const GROUP_QR_NUMBER = '1124313894';

const FONT = '"PingFang SC", "Microsoft YaHei", "Noto Sans SC", "Hiragino Sans GB", system-ui, sans-serif';

const COLOR = {
  bg: '#f4f0e6',
  card: '#ffffff',
  cardLine: '#e6dece',
  ink: '#1f2430',
  soft: '#465063',
  muted: '#8b93a1',
  line: '#ddd4c2',
  shiny: '#cf4f34',
  shinySoft: '#fbe9e3',
  normal: '#2f7a63',
  normalSoft: '#e5f2ec',
};

const font = (weight: number, size: number): string => `${weight} ${size}px ${FONT}`;

interface PosterRow {
  pet: PosterPet;
  x: number;
  y: number;
  w: number;
}

interface PosterLayout {
  height: number;
  /** 底部群二维码白卡的顶边 y */
  qrY: number;
  groups: Array<{
    group: PosterAccountGroup;
    y: number;
    sections: Array<{
      kind: 'shiny' | 'normal';
      y: number;
      rows: PosterRow[];
    }>;
  }>;
}

export function layoutPoster(groups: readonly PosterAccountGroup[]): PosterLayout {
  const out: PosterLayout = { height: 0, qrY: 0, groups: [] };
  let y = 44 + 46 + 12 + 28 + 30 + 24; // 顶部标题 + 副标题 + 说明 + 分隔线
  groups.forEach((group) => {
    const block: PosterLayout['groups'][number] = { group, y, sections: [] };
    y += GROUP_HEADER_H;
    for (const kind of ['shiny', 'normal'] as const) {
      const pets = kind === 'shiny' ? group.shiny : group.normal;
      if (pets.length === 0) continue;
      const section = { kind, y, rows: [] as PosterRow[] };
      y += SECTION_HEADER_H;
      pets.forEach((pet, index) => {
        const line = Math.floor(index / 2);
        const col = index % 2;
        // 该组精灵数为奇数时，最后一只独占整行（撑满宽度，右侧不留空）
        const wide = index === pets.length - 1 && pets.length % 2 === 1;
        section.rows.push({
          pet,
          x: PAD + col * (CARD_W + COL_GAP),
          y: y + line * (CARD_H + CARD_GAP),
          w: wide ? CONTENT_W : CARD_W,
        });
      });
      const lines = Math.ceil(pets.length / 2);
      y += lines * CARD_H + (lines - 1) * CARD_GAP;
      block.sections.push(section);
      y += 12;
    }
    out.groups.push(block);
    y += GROUP_GAP;
  });
  out.qrY = y;
  out.height = out.qrY + QR_BLOCK_H + 48;
  return out;
}

const loadImage = (url: string | null): Promise<HTMLImageElement | null> => {
  if (!url || typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    let settled = false;
    const finish = (value: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 6000);
    img.onload = () => {
      clearTimeout(timer);
      finish(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      finish(null);
    };
    img.src = url;
  });
};

const roundRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
};

const drawPill = (
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  centerY: number,
  bg: string,
  color: string,
  textFont: string,
  padX: number,
  height: number,
): number => {
  ctx.font = textFont;
  const width = ctx.measureText(text).width + padX * 2;
  roundRect(ctx, x, centerY - height / 2, width, height, height / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, centerY + 0.5);
  return width;
};

/** 在 maxWidth 内自动缩字号（用于窄卡片里的三维文字）；返回最终字号 */
const fitFontSize = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minSize: number,
  weight: number,
): number => {
  let size = startSize;
  ctx.font = font(weight, size);
  while (size > minSize && ctx.measureText(text).width > maxWidth) {
    size = Math.round((size - 0.5) * 10) / 10;
    ctx.font = font(weight, size);
  }
  return size;
};

/** 画一张窄卡片（双列之一）：头像 + 名字 + 异色/原色 + 性格 / 三维 / 特长 */
const drawPetCardNarrow = (
  ctx: CanvasRenderingContext2D,
  pet: PosterPet,
  cardX: number,
  y: number,
  avatar: HTMLImageElement | null,
) => {
  roundRect(ctx, cardX, y, CARD_W, CARD_H, 16);
  ctx.fillStyle = COLOR.card;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLOR.cardLine;
  ctx.stroke();

  // 头像圆底
  const radius = AVATAR / 2;
  const cx = cardX + 11 + radius;
  const cy = y + CARD_H / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = pet.isShiny ? COLOR.shinySoft : COLOR.normalSoft;
  ctx.fill();

  if (avatar) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(avatar, cx - radius, cy - radius, AVATAR, AVATAR);
    ctx.restore();
  } else {
    ctx.fillStyle = pet.isShiny ? COLOR.shiny : COLOR.normal;
    ctx.font = font(800, 22);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((pet.name || '?').slice(0, 1), cx, cy + 1);
  }

  const textX = cardX + 11 + AVATAR + 9;
  const maxTextW = cardX + CARD_W - 10 - textX;
  const line1 = y + 25;
  const line2 = y + 53;
  const line3 = y + 80;

  // 第一行：名字 + 异色/原色
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let nameSize = 20;
  ctx.font = font(800, nameSize);
  const badgeW = 38;
  // 长名字缩小字号，保证不压到徽标
  while (nameSize > 14 && ctx.measureText(pet.name).width > maxTextW - badgeW - 8) {
    nameSize -= 1;
    ctx.font = font(800, nameSize);
  }
  ctx.fillStyle = COLOR.ink;
  ctx.fillText(pet.name, textX, line1);
  const nameWidth = ctx.measureText(pet.name).width;
  const badgeX = Math.min(textX + nameWidth + 8, cardX + CARD_W - 10 - badgeW);
  if (pet.isShiny) {
    drawPill(ctx, '异色', badgeX, line1, COLOR.shinySoft, COLOR.shiny, font(700, 11), 6, 20);
  } else {
    drawPill(ctx, '原色', badgeX, line1, COLOR.normalSoft, COLOR.normal, font(700, 11), 6, 20);
  }

  // 第二行：性格 + 特长
  let cursor = textX;
  ctx.font = font(500, 14.5);
  ctx.fillStyle = COLOR.muted;
  ctx.fillText('性格：', cursor, line2);
  cursor += ctx.measureText('性格：').width;
  ctx.font = font(700, 15.5);
  ctx.fillStyle = COLOR.ink;
  const nature = pet.nature || '—';
  ctx.fillText(nature, cursor, line2);
  cursor += ctx.measureText(nature).width + 12;

  ctx.font = font(500, 14.5);
  ctx.fillStyle = COLOR.muted;
  ctx.fillText('特长：', cursor, line2);
  cursor += ctx.measureText('特长：').width;
  ctx.font = font(700, 15.5);
  ctx.fillStyle = COLOR.ink;
  ctx.fillText(pet.speciality || '无', cursor, line2);

  // 第三行：三维（窄卡里自动缩字号）
  ctx.font = font(500, 13.5);
  ctx.fillStyle = COLOR.muted;
  ctx.fillText('三维：', textX, line3);
  const bonusLabelW = ctx.measureText('三维：').width;
  const bonusText = formatBlessingBonuses([...pet.bonuses]);
  fitFontSize(ctx, bonusText, maxTextW - bonusLabelW, 13.5, 10.5, 500);
  ctx.fillStyle = COLOR.soft;
  ctx.fillText(bonusText, textX + bonusLabelW, line3);
};

/** 画一张整行宽卡（分组里最后一只落单时）：头像 + 名字 + 异色/原色 + 性格 · 特长 · 三维 一行排开 */
const drawPetCardWide = (
  ctx: CanvasRenderingContext2D,
  pet: PosterPet,
  cardX: number,
  y: number,
  avatar: HTMLImageElement | null,
) => {
  const cardW = CONTENT_W;
  const cardH = CARD_H;
  roundRect(ctx, cardX, y, cardW, cardH, 16);
  ctx.fillStyle = COLOR.card;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLOR.cardLine;
  ctx.stroke();

  const radius = 33;
  const cx = cardX + 16 + radius;
  const cy = y + cardH / 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = pet.isShiny ? COLOR.shinySoft : COLOR.normalSoft;
  ctx.fill();

  if (avatar) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(avatar, cx - radius, cy - radius, radius * 2, radius * 2);
    ctx.restore();
  } else {
    ctx.fillStyle = pet.isShiny ? COLOR.shiny : COLOR.normal;
    ctx.font = font(800, 26);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((pet.name || '?').slice(0, 1), cx, cy + 1);
  }

  const textX = cardX + 16 + radius * 2 + 14;
  const maxTextW = cardX + cardW - 14 - textX;
  const line1 = y + 34;
  const line2 = y + 68;

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let nameSize = 24;
  ctx.font = font(800, nameSize);
  while (nameSize > 15 && ctx.measureText(pet.name).width > maxTextW - 52) {
    nameSize -= 1;
    ctx.font = font(800, nameSize);
  }
  ctx.fillStyle = COLOR.ink;
  ctx.fillText(pet.name, textX, line1);
  const nameWidth = ctx.measureText(pet.name).width;
  if (pet.isShiny) {
    drawPill(ctx, '异色', textX + nameWidth + 10, line1, COLOR.shinySoft, COLOR.shiny, font(700, 12), 7, 22);
  } else {
    drawPill(ctx, '原色', textX + nameWidth + 10, line1, COLOR.normalSoft, COLOR.normal, font(700, 12), 7, 22);
  }

  // 第二行：性格 · 特长 · 三维 同行
  let cursor = textX;
  ctx.font = font(500, 16);
  ctx.fillStyle = COLOR.muted;
  ctx.fillText('性格：', cursor, line2);
  cursor += ctx.measureText('性格：').width;
  ctx.font = font(700, 18);
  ctx.fillStyle = COLOR.ink;
  const nature = pet.nature || '—';
  ctx.fillText(nature, cursor, line2);
  cursor += ctx.measureText(nature).width + 20;

  ctx.font = font(500, 16);
  ctx.fillStyle = COLOR.muted;
  ctx.fillText('特长：', cursor, line2);
  cursor += ctx.measureText('特长：').width;
  ctx.font = font(700, 18);
  ctx.fillStyle = COLOR.ink;
  const speciality = pet.speciality || '无';
  ctx.fillText(speciality, cursor, line2);
  cursor += ctx.measureText(speciality).width + 20;

  ctx.font = font(500, 15.5);
  ctx.fillStyle = COLOR.muted;
  ctx.fillText('三维：', cursor, line2);
  cursor += ctx.measureText('三维：').width;
  const bonusText = formatBlessingBonuses([...pet.bonuses]);
  fitFontSize(ctx, bonusText, cardX + cardW - 14 - cursor, 15.5, 11, 500);
  ctx.fillStyle = COLOR.soft;
  ctx.fillText(bonusText, cursor, line2);
};

const drawPetCard = (
  ctx: CanvasRenderingContext2D,
  pet: PosterPet,
  cardX: number,
  y: number,
  w: number,
  avatar: HTMLImageElement | null,
) => {
  if (w > CARD_W + 1) drawPetCardWide(ctx, pet, cardX, y, avatar);
  else drawPetCardNarrow(ctx, pet, cardX, y, avatar);
};

export interface PosterRenderOptions {
  date?: Date;
}

export async function renderBlessingPosterPng(
  groups: readonly PosterAccountGroup[],
  options: PosterRenderOptions = {},
): Promise<string> {
  const date = options.date ?? new Date();
  const layout = layoutPoster(groups);
  const totals = posterTotals(groups);

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * SCALE;
  canvas.height = Math.round(layout.height * SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前环境不支持画布导出');
  ctx.scale(SCALE, SCALE);

  // 背景
  ctx.fillStyle = COLOR.bg;
  ctx.fillRect(0, 0, WIDTH, layout.height);

  // 顶部：标题 / 汇总 / 说明
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = COLOR.ink;
  ctx.font = font(800, 44);
  ctx.fillText('可赐福精灵清单', PAD, 44 + 22);

  ctx.font = font(600, 20);
  ctx.fillStyle = COLOR.soft;
  ctx.fillText(
    `共 ${totals.total} 只 · 异色 ${totals.shiny} 只 · 原色 ${totals.normal} 只 · ${groups.length} 个账号 · ${posterDateLabel(date)}`,
    PAD,
    44 + 46 + 12 + 12,
  );

  ctx.font = font(500, 16);
  ctx.fillStyle = COLOR.muted;
  ctx.fillText(
    '异色精灵可赐福异色蛋（3 个祝福项坠） · 原色精灵可赐福普通蛋（1 个祝福项坠）',
    PAD,
    44 + 46 + 12 + 28 + 18,
  );

  ctx.strokeStyle = COLOR.line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAD, 44 + 46 + 12 + 28 + 34);
  ctx.lineTo(WIDTH - PAD, 44 + 46 + 12 + 28 + 34);
  ctx.stroke();

  // 预加载头像（同 URL 只加载一次；失败返回 null 用首字占位）
  const avatarKeys = new Map<string, string | null>();
  for (const block of layout.groups) {
    for (const section of block.sections) {
      for (const row of section.rows) {
        const key = `${row.pet.speciesId}:${row.pet.isShiny ? 's' : 'n'}`;
        if (!avatarKeys.has(key)) {
          avatarKeys.set(key, petAvatarUrl(row.pet.speciesId, row.pet.isShiny ? 'shiny' : 'normal'));
        }
      }
    }
  }
  const loaded = new Map<string, HTMLImageElement | null>();
  const [qrImage] = await Promise.all([
    loadImage(qrImageUrl),
    ...[...avatarKeys.entries()].map(async ([key, url]) => {
      loaded.set(key, await loadImage(url));
    }),
  ]);

  // 账号分组
  for (const block of layout.groups) {
    const { group, y } = block;
    // 序号 + 账号名 + UID
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = COLOR.ink;
    ctx.font = font(800, 30);
    ctx.fillText(`${group.seq}.`, PAD, y + 28);
    let x = PAD + ctx.measureText(`${group.seq}.`).width + 6;
    ctx.font = font(800, 30);
    ctx.fillText(group.account, x, y + 28);
    x += ctx.measureText(group.account).width + 12;
    if (group.uid) {
      drawPill(ctx, `UID ${group.uid}`, x, y + 28, '#e9e1d0', COLOR.soft, font(700, 15), 10, 26);
    }
    ctx.textAlign = 'right';
    ctx.font = font(700, 19);
    ctx.fillStyle = COLOR.soft;
    ctx.fillText(`共 ${group.total} 只`, WIDTH - PAD, y + 28);
    ctx.textAlign = 'left';

    for (const section of block.sections) {
      const isShiny = section.kind === 'shiny';
      const pets = isShiny ? group.shiny : group.normal;
      const color = isShiny ? COLOR.shiny : COLOR.normal;
      // 小圆点 + 组标题 + 只数
      ctx.beginPath();
      ctx.arc(PAD + 6, section.y + 14, 6, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.font = font(800, 21);
      ctx.fillStyle = color;
      ctx.fillText(isShiny ? '异色精灵' : '原色精灵', PAD + 20, section.y + 15);
      const titleWidth = ctx.measureText(isShiny ? '异色精灵' : '原色精灵').width;
      ctx.font = font(600, 17);
      ctx.fillStyle = COLOR.muted;
      ctx.fillText(`· ${pets.length} 只`, PAD + 20 + titleWidth + 8, section.y + 15);

      ctx.textAlign = 'right';
      ctx.font = font(500, 15);
      ctx.fillStyle = COLOR.muted;
      ctx.fillText(
        isShiny ? '可赐福异色蛋 · 3 个祝福项坠' : '可赐福普通蛋 · 1 个祝福项坠',
        WIDTH - PAD,
        section.y + 15,
      );
      ctx.textAlign = 'left';

      for (const row of section.rows) {
        const key = `${row.pet.speciesId}:${row.pet.isShiny ? 's' : 'n'}`;
        const avatar = loaded.get(key) ?? null;
        drawPetCard(ctx, row.pet, row.x, row.y, row.w, avatar);
      }
    }
  }

  // 底部：群聊二维码白卡（每张图都附带）
  const qrX = PAD;
  const qrY = layout.qrY;
  const qrW = CONTENT_W;
  roundRect(ctx, qrX, qrY, qrW, QR_BLOCK_H, 20);
  ctx.fillStyle = COLOR.card;
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLOR.cardLine;
  ctx.stroke();

  const pad = 20;
  const qrBoxX = qrX + pad;
  const qrBoxY = qrY + (QR_BLOCK_H - QR_SIZE) / 2;
  if (qrImage) {
    // 二维码白底（图片本身带白底，直接圆角裁剪绘制）
    ctx.save();
    roundRect(ctx, qrBoxX, qrBoxY, QR_SIZE, QR_SIZE, 12);
    ctx.clip();
    ctx.drawImage(qrImage, qrBoxX, qrBoxY, QR_SIZE, QR_SIZE);
    ctx.restore();
  } else {
    roundRect(ctx, qrBoxX, qrBoxY, QR_SIZE, QR_SIZE, 12);
    ctx.fillStyle = '#f6efe4';
    ctx.fill();
    ctx.fillStyle = COLOR.soft;
    ctx.font = font(700, 15);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('QQ 群', qrBoxX + QR_SIZE / 2, qrBoxY + QR_SIZE / 2 - 10);
    ctx.fillText(GROUP_QR_NUMBER, qrBoxX + QR_SIZE / 2, qrBoxY + QR_SIZE / 2 + 12);
  }
  // 二维码细边框
  roundRect(ctx, qrBoxX, qrBoxY, QR_SIZE, QR_SIZE, 12);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = COLOR.cardLine;
  ctx.stroke();

  const qrTextX = qrBoxX + QR_SIZE + 22;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = COLOR.ink;
  ctx.font = font(800, 25);
  ctx.fillText(`扫码进群 · ${GROUP_QR_TITLE}`, qrTextX, qrY + 56);

  ctx.fillStyle = COLOR.soft;
  ctx.font = font(700, 19);
  ctx.fillText(`QQ 群号：${GROUP_QR_NUMBER}`, qrTextX, qrY + 96);

  ctx.fillStyle = COLOR.muted;
  ctx.font = font(500, 15.5);
  ctx.fillText('更多可赐福精灵与换蛋信息，欢迎进群交流', qrTextX, qrY + 130);

  // 底部小字
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(500, 15);
  ctx.fillStyle = COLOR.muted;
  ctx.fillText(`小布助手 · 精灵赐福 · 生成于 ${posterDateLabel(date)}`, WIDTH / 2, layout.height - 24);

  return canvas.toDataURL('image/png');
}
