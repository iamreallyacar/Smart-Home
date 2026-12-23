import { useEffect, useState } from 'react';
import type { HomeState } from '@smart-home/shared';
import { fetchHomeState } from '../api/client';

export function PanelApp() {
  const [state, setState] = useState<HomeState | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchHomeState()
      .then(setState)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unknown error');
      });
  }, []);

  return (
    <main style={{ padding: '2rem', maxWidth: '640px', margin: '0 auto' }}>
      <h1>Smart Home — Control Panel</h1>
      <p style={{ color: '#666' }}>
        Route: <code>/panel</code> (isolated in <code>web/src/panel/</code>)
      </p>
      {error && <p style={{ color: 'crimson' }}>Error: {error}</p>}
      {state ? (
        <pre style={{ background: '#f4f4f5', padding: '1rem', borderRadius: '8px' }}>
          {JSON.stringify(state, null, 2)}
        </pre>
      ) : (
        !error && <p>Connecting to backend...</p>
      )}
    </main>
  );
}
