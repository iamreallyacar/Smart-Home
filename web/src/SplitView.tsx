import { PanelApp } from './panel/PanelApp';
import { SceneApp } from './scene/SceneApp';
import './split.css';

export function SplitView() {
  return (
    <div className="split-shell">
      <nav className="split-nav" aria-label="View switcher">
        <span className="split-brand">Smart Home</span>
        <div className="split-links">
          <a href="/" className="split-link split-link--active">
            Split View
          </a>
          <a href="/panel" className="split-link">
            Panel Only
          </a>
          <a href="/scene" className="split-link">
            3D Scene Only
          </a>
        </div>
      </nav>
      <div className="split-body">
        <section className="split-pane split-pane--panel" aria-label="Control panel">
          <PanelApp embedded />
        </section>
        <section className="split-pane split-pane--scene" aria-label="3D smart home diorama">
          <SceneApp embedded />
        </section>
      </div>
    </div>
  );
}
