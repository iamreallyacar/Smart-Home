import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';

const PanelApp = lazy(() =>
  import('./panel/PanelApp').then((m) => ({ default: m.PanelApp })),
);
const SceneApp = lazy(() =>
  import('./scene/SceneApp').then((m) => ({ default: m.SceneApp })),
);

const path = window.location.pathname;
const RootView = path.startsWith('/scene') ? SceneApp : PanelApp;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <RootView />
    </Suspense>
  </StrictMode>,
);
