import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PanelApp } from './panel/PanelApp';
import { SceneApp } from './scene/SceneApp';

const path = window.location.pathname;
const RootView = path.startsWith('/scene') ? SceneApp : PanelApp;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootView />
  </StrictMode>,
);
