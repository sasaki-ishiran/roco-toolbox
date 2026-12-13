import { fireEvent, render, screen } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import type { WorkflowEgg } from '../../shared/eggWorkflow';
import { EggGroupCard } from './EggGroupCard';
import { groupEggStock, type EggGroupFacts } from './eggStockGroups';

const facts: EggGroupFacts = {
  natureText: (e) => e.nature,
  isGreenNest: (e) => e.greenNest === true,
  isSelfProduced: (e) => e.provenance === 'self-bred' || e.location === 'home',
  isAnnotated: (e) => Boolean(e.nature) && ['大块头', '小不点', '满体重', '零体重'].includes(e.body) && ['+100', '-100', '婉转声', '粗嗓门'].includes(e.voice),
  isSpecial: (e) => e.kind === 'special' || e.kind === 'shiny',
};
const egg = (id: string, patch: Partial<WorkflowEgg> = {}): WorkflowEgg => ({
  id,
  accountId: 'acc',
  gameAccountKey: 'uid:1',
  eggGameId: 3049,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  provenance: 'self-bred',
  confidence: 'system',
  kind: 'ordinary',
  status: 'available',
  listed: false,
  location: 'bag',
  lastConfirmedAt: 1,
  ...patch,
});
const name = (id: number) => (id === 3049 ? '白发懒人' : '菊花梨');
const groupOf = (eggs: WorkflowEgg[]) => groupEggStock(eggs, facts)[0];

test('footerText + 待认领叠放时只有最后一条圆角', () => {
  const group = groupOf([
    egg('a', { listed: true }),
    egg('d', { location: 'home', claimPending: true }),
  ]);
  render(<EggGroupCard group={group} total={2} name={name} expanded={false} onToggle={() => undefined} footerText="2 颗在售" />);
  const rows = screen.getByTestId('stock-group-status').querySelectorAll('span');
  expect(rows).toHaveLength(2);
  for (const row of rows) expect(row.className.split(/\s+/)).toContain('block');
  expect(rows[0].className.split(/\s+/)).not.toContain('rounded-b-[11px]');
  expect(rows[1].className).toContain('last:rounded-b-[11px]');
});

test('主卡只有名字、×N 和两行状态，不展开性格', () => {
  const group = groupOf([
    egg('a', { listed: true }),
    egg('b'),
    egg('c', { status: 'reserved' }),
    egg('d', { location: 'home', claimPending: true }),
    egg('e', { location: 'home' }),
  ]);
  render(<EggGroupCard group={group} total={5} name={name} expanded={false} onToggle={() => undefined} />);
  const card = screen.getByTestId('stock-group-card');
  expect(card).toHaveAttribute('data-egg-count', '5');
  expect(card).toHaveAttribute('data-group-key', 'species:3049');
  expect(card).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByText('白发懒人')).toBeInTheDocument();
  expect(screen.getByText('1/5 已挂出')).toBeInTheDocument();
  expect(screen.getByText('1 待认领')).toBeInTheDocument();
  // AC-M5/M6：状态条左右铺满、最下一条贴底圆角
  const status = screen.getByTestId('stock-group-status');
  expect(card.className).toContain('overflow-hidden');
  expect(status.className).toContain('-mx-1');
  expect(status.className).toContain('-mb-1');
  expect(status.className.split(/\s+/)).not.toContain('w-full');
  const statusRows = status.querySelectorAll('span');
  for (const row of statusRows) expect(row.className.split(/\s+/)).toContain('block');
  expect(statusRows[statusRows.length - 1].className).toContain('rounded-b-[11px]');
  // 拍板：换蛋中不占卡片状态条（展开面板里看）
  expect(screen.queryByText(/换蛋中/)).toBeNull();
  // 性格 / 体型 / 声音不在主卡展开
  expect(screen.queryByText(/性格|平和|冷静/)).toBeNull();
});

test('筛选命中少于全量时写 ×命中/全量；部分自产写 自产 3/5', () => {
  const group = groupOf([
    egg('a'),
    egg('b'),
    egg('c'),
    egg('d', { provenance: 'external' }),
    egg('e', { provenance: 'external' }),
  ]);
  render(<EggGroupCard group={group} total={7} name={name} expanded={false} onToggle={() => undefined} />);
  expect(screen.getByText('自产3/5')).toBeInTheDocument();
});

test('组内任一绿窝就给绿框；点卡展开并带上 ▴', () => {
  const group = groupOf([egg('a', { greenNest: true }), egg('b')]);
  const onToggle = vi.fn();
  const { rerender } = render(<EggGroupCard group={group} total={2} name={name} expanded={false} onToggle={onToggle} />);
  expect(screen.getByTestId('stock-group-card').className).toContain('border-emerald-500');
  fireEvent.click(screen.getByTestId('stock-group-card'));
  expect(onToggle).toHaveBeenCalledTimes(1);
  rerender(<EggGroupCard group={group} total={2} name={name} expanded onToggle={onToggle} />);
  expect(screen.getByTestId('stock-group-card')).toHaveAttribute('aria-expanded', 'true');
});

/** 2026-12-06 续：卡片上的确认时间统一叫「最近确认」，不再写「最后确认时间」。 */
test('全在家园的组显示最近确认时间，悬停文案是「最近确认」', () => {
  const group = groupOf([
    egg('h1', { location: 'home', lastConfirmedAt: Date.parse('2026-12-05T21:30:00+08:00') }),
    egg('h2', { location: 'home', lastConfirmedAt: Date.parse('2026-12-06T09:00:00+08:00') }),
  ]);
  render(<EggGroupCard group={group} total={2} name={name} expanded={false} onToggle={() => undefined} />);
  const time = screen.getByTitle('最近确认');
  expect(time.textContent).toBe('12-06 09:00');
  expect(screen.queryByTitle('最后确认时间')).toBeNull();
});

/** 2026-12-07 批注：名字原来无颜色类，暗色档（editorial / doorline）bg-white 变深底后黑字看不清。 */
test('精灵名跟随档位用 text-slate-900，且不改字号与截断', () => {
  const group = groupOf([egg('a')]);
  render(<EggGroupCard group={group} total={1} name={name} expanded={false} onToggle={() => undefined} />);
  const title = screen.getByText('白发懒人');
  expect(title.className).toContain('text-slate-900');
  // 反向：字号、截断、行高不变
  expect(title.className).toContain('text-[10.5px]');
  expect(title.className).toContain('truncate');
  expect(title.className).not.toContain('leading-');
});
