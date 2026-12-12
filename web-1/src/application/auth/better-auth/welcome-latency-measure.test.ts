import { performance } from 'node:perf_hooks';
import { describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  options: null as unknown,
  delayMs: 0,
  sends: 0,
  pending: [] as Promise<void>[],
}));
vi.mock('better-auth', () => ({
  betterAuth: (options: unknown) => {
    state.options = options;
    return {};
  },
}));
vi.mock('better-auth/adapters/prisma', () => ({ prismaAdapter: () => ({}) }));
vi.mock('better-auth/api', () => ({
  createAuthMiddleware: (fn: unknown) => fn,
}));
vi.mock('better-auth/plugins', () => ({
  bearer: () => ({}),
  magicLink: () => ({}),
}));
vi.mock('./registration-welcome.dispatch', () => ({
  kickRegistrationWelcome: () => {
    state.sends++;
    const pending = new Promise<void>(resolve =>
      setTimeout(resolve, state.delayMs)
    );
    state.pending.push(pending);
    return pending;
  },
}));
vi.mock('@app/event-log/event-log.client', () => ({
  writeRawEventLog_IO: vi.fn(async () => undefined),
}));
vi.mock('./auth-token-bridge', () => ({
  resolveCanonicalFrontendOrigin: () => 'http://localhost:3000',
}));
vi.mock('./better-auth-hooks', () => ({
  handleLoginTokenBridge: vi.fn(),
  handleOAuthCallback: vi.fn(),
  handleSessionCreated: vi.fn(),
  handleSignOut: vi.fn(),
}));
vi.mock('./better-auth-failure-tracking', () => ({
  handleAuthFailure: vi.fn(),
}));

describe('welcome latency candidate', () => {
  it('does not hold the actual registration hook for slow welcome dispatch', async () => {
    await import('./better-auth.config');
    const options = state.options as {
      databaseHooks: {
        user: {
          create: {
            after: (user: Record<string, unknown>, ctx: null) => Promise<void>;
          };
        };
      };
    };
    const after = options.databaseHooks.user.create.after;
    const durations: [number[], number[]] = [[], []];
    for (const [index, delayMs] of [0, 1500].entries()) {
      state.delayMs = delayMs;
      for (let n = 0; n < 2; n++) {
        const start = performance.now();
        await after(
          {
            id: `local-${index}-${n}`,
            email: `local-${index}-${n}@example.test`,
            name: 'Owned user',
            account_type: 'CLIENT',
            role_id: 'role_client',
          },
          null
        );
        (index === 0 ? durations[0] : durations[1]).push(
          performance.now() - start
        );
      }
    }
    const average = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    const baseline = average(durations[0]);
    const delayed = average(durations[1]);
    console.log(
      `WELCOME_HOOK_CANDIDATE baseline_ms=${baseline.toFixed(1)} delayed_ms=${delayed.toFixed(1)} delta_ms=${(delayed - baseline).toFixed(1)} n_per_case=2`
    );
    expect(state.sends).toBe(4);
    expect(delayed - baseline).toBeLessThan(500);
    await Promise.all(state.pending);
  }, 10000);
});
