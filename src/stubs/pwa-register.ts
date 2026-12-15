// Stub usado só no build de demonstração em arquivo único (sem service worker).
export function useRegisterSW() {
  return { needRefresh: [false, () => {}], offlineReady: [false, () => {}], updateServiceWorker: async () => {} } as const;
}
