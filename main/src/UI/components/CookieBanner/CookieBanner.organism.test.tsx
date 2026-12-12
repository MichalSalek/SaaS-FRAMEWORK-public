import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { useCookieConsentStore } from '../../../application/stores/cookieConsent.store';
import { CookieBannerOrganism } from './CookieBanner.organism';

const router = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/router', () => ({
  useRouter: () => ({ pathname: router.pathname, push: vi.fn() }),
}));
vi.mock('../../contexts/AuthContext.composition', () => ({
  useAuth: () => ({ isLoggedIn: false }),
}));

function scrim(container: HTMLElement) {
  return container.querySelector('[aria-hidden="true"][class*="scrim"]');
}

describe('CookieBanner focus overlay', () => {
  beforeEach(() => {
    router.pathname = '/';
    act(() => {
      useCookieConsentStore.setState({ consent: null });
    });
  });
  afterEach(() => {
    document.body.style.overflow = '';
  });

  it('dims the page, locks scroll and holds focus while no choice is made', async () => {
    const { container } = renderWithProviders(<CookieBannerOrganism />);
    const dialog = screen.getByRole('dialog');
    expect(scrim(container)).not.toBeNull();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.body.style.overflow).toBe('hidden');
    await waitFor(() => expect(document.activeElement).toBe(dialog));
  });

  it('closes with the scrim and releases scroll after a choice', () => {
    const { container } = renderWithProviders(<CookieBannerOrganism />);
    fireEvent.click(screen.getByRole('button', { name: /acceptAll/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(scrim(container)).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('keeps the policy pages readable: no scrim and no scroll lock there', () => {
    router.pathname = '/privacy';
    const { container } = renderWithProviders(<CookieBannerOrganism />);
    expect(screen.getByRole('dialog').getAttribute('aria-modal')).toBe('false');
    expect(scrim(container)).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });
});
