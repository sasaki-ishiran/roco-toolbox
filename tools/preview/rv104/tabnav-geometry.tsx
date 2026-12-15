import { createRoot } from 'react-dom/client';
import '../../../src/index.css';
import { TabNav } from '../../../src/ui/TabNav';

createRoot(document.getElementById('root')!).render(
  <div>
    <TabNav active="dashboard" onChange={() => undefined} />
  </div>,
);
