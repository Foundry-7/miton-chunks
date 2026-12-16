import { StrictMode } from 'react';
import { installShowcaseSpecimenTauri } from './showcaseSpecimenTauri';
import { createRoot } from 'react-dom/client';
import '@/styles/globals.css';
import { MotionProvider } from '@/lib/MotionProvider';
import { ModelDashboardSpecimen } from './ModelDashboardSpecimen';
import { useUIStore } from '@/stores/uiStore';

const params = new URLSearchParams(window.location.search);
const theme = (params.get('theme') ?? 'daylight') === 'midnight' ? 'midnight' : 'daylight';
document.documentElement.dataset.theme = theme;

useUIStore.setState({ currentPane: 'models' });

const root = document.getElementById('root');
if (root === null) throw new Error('model dashboard specimen root is missing.');

installShowcaseSpecimenTauri();

createRoot(root).render(
  <StrictMode>
    <MotionProvider>
      <ModelDashboardSpecimen theme={theme} />
    </MotionProvider>
  </StrictMode>,
);
