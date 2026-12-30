/**
 * Gate all `window.__YESSON_*` and `window.__yesson*` benchmark/test hooks strictly
 * behind local dev mode or explicit build-time test opt-in so production builds
 * never leak internal editor/graph/database debug handles (BUG-042).
 */
export function areTestHooksEnabled(): boolean {
  return (
    import.meta.env.DEV ||
    import.meta.env.VITE_ENABLE_TEST_HOOKS === 'true' ||
    import.meta.env.VITE_ENABLE_BENCH === 'true'
  );
}
