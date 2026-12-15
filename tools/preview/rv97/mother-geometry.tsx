import { createRoot } from 'react-dom/client';
import '../../../src/index.css';
import type { MotherGroup } from '../../../src/domain/petFilters';
import { MotherView } from '../../../src/ui/MotherView';

const makeGroup = (index: number, groupId: number, count: number): MotherGroup => ({
  chainKey: `egg:${3000 + index}`,
  eggGameId: 3000 + index,
  collected: false,
  quality: false,
  motherClass: null,
  formLabel: `精灵${index}`,
  number: String(index).padStart(3, '0'),
  eggGroups: [groupId],
  memberIndexes: [],
});

const groups: MotherGroup[] = [
  ...Array.from({ length: 16 }, (_, i) => makeGroup(i + 1, 1, 16)),
  ...Array.from({ length: 3 }, (_, i) => makeGroup(20 + i, 2, 3)),
  ...Array.from({ length: 8 }, (_, i) => makeGroup(40 + i, 3, 8)),
];

createRoot(document.getElementById('root')!).render(
  <div style={{ width: '100%' }}>
    <MotherView
      owned={[]}
      searchIndex={new Map()}
      eggGroupNames={{ 1: '水族', 2: '虫', 3: '飞行' }}
      motherGroups={groups}
      mode="perfect"
      status="missing"
    />
  </div>,
);
