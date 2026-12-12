import { PricingPlanValue } from '@kernel/domain/pricing/pricing.config';
import type { ReactNode } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { queryKeys } from '../../../application/http/queryKeys.factory';

const state = vi.hoisted(() => ({
  query: {} as Record<string, string>,
  result: vi.fn(),
  account: vi.fn(),
  proof: null as unknown,
}));
vi.mock('next/router', () => ({
  useRouter: () => ({ isReady: true, query: state.query }),
}));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../../../application/http/io', () => ({
  contractEndpoint: () => state.result,
}));
vi.mock(
  '../../../application/client-device-storage/purchase-change-proof',
  () => ({ readPurchaseChangeProof: () => state.proof })
);
vi.mock('../../shared/hooks/useCurrentUserAccount', () => ({
  useCurrentUserAccount: () =>
    useQuery({
      queryKey: queryKeys.account.current,
      queryFn: state.account,
      staleTime: 60_000,
    }),
}));
const currentAccount = (plan = 'PRO') => ({
  id: 'user-a',
  stylist_account: {
    account_id: 'account-a',
    pricing_plan: plan,
    subscription_status: 'ACTIVE',
    cancel_at_period_end: false,
    cancel_at: null,
    billing: { billingPeriod: 'monthly' },
  },
});
vi.mock('../../layouts/AppLayout.composition', () => ({
  AppLayoutComposition: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));
vi.mock('../../components/AppHero/useReportHeroVisibility', () => ({
  useReportHeroVisibility: vi.fn(),
}));
vi.mock('./CheckoutSuccess.organism', () => ({
  CheckoutSuccessOrganism: ({
    plan,
    resume,
  }: {
    plan: string;
    resume: { sessionId: string };
  }) => (
    <div>
      confirmed {plan} {resume.sessionId}
    </div>
  ),
}));
vi.mock('../../components/Skeleton/Skeleton.atom', () => ({
  SkeletonAtom: () => <span />,
}));
vi.mock('../../components/Button/LinkButton.atom', () => ({
  LinkButtonAtom: ({ children }: { children: ReactNode }) => (
    <span>{children}</span>
  ),
}));
vi.mock('../../components/Button/Button.atom', () => ({
  ButtonAtom: ({
    children,
    onClick,
  }: {
    children: ReactNode;
    onClick: () => void;
  }) => <button onClick={onClick}>{children}</button>,
}));
vi.mock('../../components/ErrorState/ErrorState.molecule', () => ({
  ErrorStateMolecule: ({ onRetry }: { onRetry: () => void }) => (
    <button onClick={onRetry}>retry account</button>
  ),
}));
import { CheckoutReturnPageComposition } from './CheckoutReturnPage.composition';

function mount(plan = 'PRO') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  client.setQueryData(queryKeys.account.current, currentAccount(plan));
  const tree = () => (
    <QueryClientProvider client={client}>
      <CheckoutReturnPageComposition />
    </QueryClientProvider>
  );
  const view = render(tree());
  return () => view.rerender(tree());
}
afterEach(cleanup);
beforeEach(() => {
  state.query = {};
  state.result.mockReset();
  state.account.mockReset().mockResolvedValue(currentAccount());
  state.proof = null;
});
describe('checkout return ownership', () => {
  it('waits for the owned session instead of trusting URL and current plan', async () => {
    state.query = {
      sessionId: 'cs_test_a',
      plan: PricingPlanValue.PRO,
      period: 'month',
    };
    let resolve!: (value: unknown) => void;
    state.result.mockReturnValue(
      new Promise(r => {
        resolve = r;
      })
    );
    mount();
    expect(screen.queryByText(/confirmed PRO/)).not.toBeInTheDocument();
    resolve({
      status: 'confirmed',
      target: { planId: PricingPlanValue.PRO, billingPeriod: 'month' },
    });
    expect(
      await screen.findByText('confirmed PRO cs_test_a')
    ).toBeInTheDocument();
    expect(state.result).toHaveBeenCalledWith(
      { sessionId: 'cs_test_a' },
      { signal: expect.any(AbortSignal) }
    );
  });
  it('keeps an expired owned session neutral even if the plan already matches', async () => {
    state.query = { sessionId: 'cs_test_a', plan: PricingPlanValue.PRO };
    state.result.mockResolvedValue({
      status: 'expired',
      target: { planId: PricingPlanValue.PRO, billingPeriod: 'month' },
    });
    mount();
    expect(await screen.findByText('pendingTitle')).toBeInTheDocument();
    expect(screen.queryByText(/confirmed PRO/)).not.toBeInTheDocument();
  });
  it('rejects a direct change URL without operation proof', async () => {
    state.query = {
      change: 'completed',
      plan: PricingPlanValue.PRO,
      period: 'month',
    };
    mount();
    expect(await screen.findByText('pendingTitle')).toBeInTheDocument();
    expect(state.result).not.toHaveBeenCalled();
  });
  it('accepts a direct change only with operation proof and matching current entitlement', async () => {
    state.query = {
      change: 'completed',
      proof: 'change_token',
      plan: 'STUDIO',
      period: 'year',
    };
    state.proof = { plan: PricingPlanValue.PRO, period: 'month' };
    mount();
    expect(
      await screen.findByText('confirmed PRO change_token')
    ).toBeInTheDocument();
    expect(state.result).not.toHaveBeenCalled();
  });
});

describe('checkout polling', () => {
  const target = { planId: PricingPlanValue.PRO, billingPeriod: 'month' };
  async function advance(ms: number) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    state.query = { sessionId: 'cs_test_a' };
  });
  afterEach(() => vi.useRealTimers());

  it('waits for the webhook, then checks the account before showing success', async () => {
    let confirmed = false;
    state.result.mockImplementation(async () => ({
      status: confirmed ? 'confirmed' : 'pending',
      target,
    }));
    state.account.mockImplementation(async () =>
      currentAccount(confirmed ? 'PRO' : 'FREE')
    );
    mount('FREE');
    await advance(10);
    for (let tick = 0; tick < 3; tick++) {
      await advance(1500);
    }
    expect(screen.queryByText(/confirmed PRO/)).not.toBeInTheDocument();
    confirmed = true;
    await advance(1500);
    await advance(10);
    expect(screen.getByText(/confirmed PRO/)).toBeInTheDocument();
    expect(state.account).toHaveBeenCalledTimes(1);
    expect(state.result).toHaveBeenCalledTimes(5);
    await advance(6000);
    expect(state.result).toHaveBeenCalledTimes(5);
  });

  it('waits for a fresh account even when the cached plan matches, and can retry a failed read', async () => {
    let rejectAccount!: (reason: Error) => void;
    state.account.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectAccount = reject;
        })
    );
    state.result.mockResolvedValue({ status: 'confirmed', target });
    mount();
    await advance(10);
    expect(screen.queryByText(/confirmed PRO/)).not.toBeInTheDocument();
    await act(async () => {
      rejectAccount(new Error('Account unavailable'));
    });
    await advance(10);
    expect(screen.getByText('retry account')).toBeInTheDocument();
    fireEvent.click(screen.getByText('retry account'));
    await advance(10);
    expect(screen.getByText(/confirmed PRO/)).toBeInTheDocument();
  });

  it('allows a slow owned lookup to finish across two polling ticks', async () => {
    let resolveSlow!: (value: unknown) => void;
    state.result
      .mockResolvedValueOnce({ status: 'pending', target })
      .mockImplementation(
        () =>
          new Promise(resolve => {
            resolveSlow = resolve;
          })
      );
    mount('FREE');
    await advance(10);
    await advance(1500);
    await advance(1500);
    expect(state.result).toHaveBeenCalledTimes(2);
    resolveSlow({ status: 'confirmed', target });
    await advance(20);
    expect(screen.getByText(/confirmed PRO/)).toBeInTheDocument();
  });

  it('starts a new polling window when the router receives another checkout', async () => {
    state.result.mockResolvedValue({ status: 'pending', target });
    const rerender = mount('FREE');
    await advance(10);
    for (let tick = 0; tick < 8; tick++) {
      await advance(1500);
    }
    await advance(10);
    expect(screen.getByText('pendingTitle')).toBeInTheDocument();
    state.query = { sessionId: 'cs_test_b' };
    rerender();
    await advance(10);
    expect(screen.getByText('checking')).toBeInTheDocument();
    state.result.mockResolvedValue({ status: 'confirmed', target });
    await advance(1510);
    expect(screen.getByText('confirmed PRO cs_test_b')).toBeInTheDocument();
  });

  it('stops after eight polls and lets the buyer retry an unconfirmed result', async () => {
    state.result.mockResolvedValue({ status: 'unknown', target: null });
    mount();
    await advance(10);
    for (let tick = 0; tick < 8; tick++) {
      await advance(1500);
    }
    await advance(10);
    expect(screen.getByText('pendingTitle')).toBeInTheDocument();
    expect(state.account).not.toHaveBeenCalled();
    expect(state.result).toHaveBeenCalledTimes(9);
    state.result.mockResolvedValue({ status: 'confirmed', target });
    fireEvent.click(screen.getByText('ctaRetry'));
    await advance(10);
    expect(screen.getByText(/confirmed PRO/)).toBeInTheDocument();
  });
});
