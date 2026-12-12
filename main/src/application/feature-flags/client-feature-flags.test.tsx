import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import {
  FEATURE_FLAG_DEFAULTS,
  FEATURE_FLAG_KEYS,
} from '@kernel/domain/feature-flags/feature-flags.config';
import { queryKeys } from '../http/queryKeys.factory';
import { usePublicFeatureFlag } from './client-feature-flags';

const mocks = vi.hoisted(() => ({ read: vi.fn() }));

vi.mock('../http/io', () => ({
  defineEndpoint: () => mocks.read,
}));

const KEY = FEATURE_FLAG_KEYS.BLOG_ENABLED;
const LIVE_VALUE = !FEATURE_FLAG_DEFAULTS[KEY];

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return {
    client,
    ...renderHook(() => usePublicFeatureFlag(KEY), { wrapper }),
  };
}

afterEach(() => {
  mocks.read.mockReset();
});

describe('usePublicFeatureFlag', () => {
  it('uses the kernel default when there has never been a successful read', async () => {
    mocks.read.mockRejectedValue(new Error('backend 503'));
    const { result, client } = setup();
    await waitFor(() =>
      expect(client.getQueryState(queryKeys.public.featureFlags)?.status).toBe(
        'error'
      )
    );
    expect(result.current).toBe(FEATURE_FLAG_DEFAULTS[KEY]);
  });

  it('keeps the last live value when a background refetch fails', async () => {
    mocks.read.mockResolvedValueOnce({ [KEY]: LIVE_VALUE });
    const { result, client } = setup();
    await waitFor(() => expect(result.current).toBe(LIVE_VALUE));

    mocks.read.mockRejectedValue(new Error('backend 429'));
    await act(async () => {
      await client.refetchQueries({ queryKey: queryKeys.public.featureFlags });
    });
    expect(client.getQueryState(queryKeys.public.featureFlags)?.status).toBe(
      'error'
    );
    expect(result.current).toBe(LIVE_VALUE);
  });
});
