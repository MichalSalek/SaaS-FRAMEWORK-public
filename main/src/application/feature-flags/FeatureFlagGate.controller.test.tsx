import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { FEATURE_FLAG_KEYS } from '@kernel/domain/feature-flags/feature-flags.config';
import type { PublicFeatureFlagState } from './client-feature-flags';
import { FeatureFlagGate } from './FeatureFlagGate.controller';

const mocks = vi.hoisted(() => ({
  replace: vi.fn(),
  state: { enabled: false, status: 'pending' } as PublicFeatureFlagState,
}));

vi.mock('next/router', () => ({
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock('next/head', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid='head'>{children}</div>
  ),
}));
vi.mock('./client-feature-flags', () => ({
  usePublicFeatureFlagState: () => mocks.state,
}));

function renderGate(serverEnabled: boolean, off?: React.ReactNode) {
  return render(
    <FeatureFlagGate
      flag={FEATURE_FLAG_KEYS.BLOG_ENABLED}
      serverEnabled={serverEnabled}
      offRedirectTo='/'
      {...(off === undefined ? {} : { off })}>
      <p>feature</p>
    </FeatureFlagGate>
  );
}

function noindex(_container: HTMLElement) {
  return document.querySelector('meta[name="robots"][content="noindex"]');
}

afterEach(() => {
  mocks.replace.mockReset();
  cleanup();
});

describe('FeatureFlagGate', () => {
  it('renders the feature at once while the read is pending and the server saw it on', () => {
    mocks.state = { enabled: false, status: 'pending' };
    const { container } = renderGate(true);
    expect(screen.getByText('feature')).toBeTruthy();
    expect(noindex(container)).toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('renders nothing and never redirects while pending when the server saw it off', () => {
    mocks.state = { enabled: false, status: 'pending' };
    const { container } = renderGate(false);
    expect(screen.queryByText('feature')).toBeNull();
    expect(noindex(container)).not.toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('shows the off content at once while pending when the server saw it off', () => {
    mocks.state = { enabled: false, status: 'pending' };
    renderGate(false, <p>coming soon</p>);
    expect(screen.getByText('coming soon')).toBeTruthy();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('lets the live flag override a stale server value in both directions', () => {
    mocks.state = { enabled: true, status: 'live' };
    renderGate(false);
    expect(screen.getByText('feature')).toBeTruthy();

    mocks.state = { enabled: false, status: 'live' };
    const { container } = renderGate(true);
    expect(screen.queryAllByText('feature')).toHaveLength(1);
    expect(noindex(container)).not.toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith('/');
  });

  it('falls back to the server value when the read failed', () => {
    mocks.state = { enabled: false, status: 'unavailable' };
    renderGate(true);
    expect(screen.getByText('feature')).toBeTruthy();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('shows the off content instead of redirecting when it is given', () => {
    mocks.state = { enabled: false, status: 'live' };
    const { container } = renderGate(true, <p>coming soon</p>);
    expect(screen.getByText('coming soon')).toBeTruthy();
    expect(screen.queryByText('feature')).toBeNull();
    expect(noindex(container)).not.toBeNull();
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});
