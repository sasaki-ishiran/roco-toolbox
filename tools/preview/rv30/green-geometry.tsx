import { createRoot } from 'react-dom/client';
import '../../../src/index.css';
import { species } from '../../../src/data/catalog';
import type { WorkflowEgg } from '../../../src/shared/eggWorkflow';
import { StockCard } from '../../../src/ui/plan/EggStorePage';

const base = {
  id: 'green-geometry',
  accountId: 'acc',
  gameAccountKey: 'uid:1',
  eggGameId: 3001,
  nature: '平和',
  body: '大块头',
  voice: '婉转声',
  provenance: 'self-bred',
  confidence: 'manual',
  kind: 'ordinary',
  status: 'available',
  listed: false,
  location: 'bag',
  labelSource: 'manual',
  heightCm: 30,
  weightGrams: 1500,
} as WorkflowEgg;

createRoot(document.getElementById('root')!).render(
  <div style={{ display: 'flex', gap: 8, padding: 8, background: '#fff' }}>
    <div style={{ width: 120 }}>
      <StockCard egg={{ ...base, id: 'no-green', greenNest: false }} species={species} onOpen={() => undefined} />
    </div>
    <div style={{ width: 120 }}>
      <StockCard egg={{ ...base, id: 'green', greenNest: true }} species={species} onOpen={() => undefined} />
    </div>
  </div>,
);
