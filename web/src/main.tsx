import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { HomeStateProvider } from './api/useHomeState';

const SplitView = lazy(() =>
  import('./SplitView').then((m) => ({ default: m.SplitView })),
);
const PanelApp = lazy(() =>
  import('./panel/PanelApp').then((m) => ({ default: m.PanelApp })),
);
const SceneApp = lazy(() =>
  import('./scene/SceneApp').then((m) => ({ default: m.SceneApp })),
);

const path = window.location.pathname;
const RootView = path.startsWith('/scene')
  ? SceneApp
  : path.startsWith('/panel')
    ? PanelApp
    : SplitView;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HomeStateProvider>
      <Suspense fallback={null}>
        <RootView />
      </Suspense>
    </HomeStateProvider>
  </StrictMode>,
);
