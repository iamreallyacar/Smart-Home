import type { HomeState } from '@smart-home/shared';

export async function fetchHomeState(): Promise<HomeState> {
  const res = await fetch('/api/state');
  if (!res.ok) {
    throw new Error(`Failed to fetch state: ${res.status}`);
  }
  return (await res.json()) as HomeState;
}
