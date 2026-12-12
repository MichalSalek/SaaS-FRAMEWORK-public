import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { RetryAddressLocationMolecule } from './RetryAddressLocation.molecule';

const { update } = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('../../../../domain/account/accountIO.possibilities.api', () => ({
  updateStylistProfile_IO: update,
}));
vi.mock('./invalidate-stylist-profile.helper', () => ({
  invalidateStylistProfileCaches: vi.fn(),
}));

const renderRetry = (
  props = {
    city: 'Kraków',
    street: 'Długa 1',
    country: 'PL' as const,
    disabled: false,
  }
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RetryAddressLocationMolecule {...props} />
    </QueryClientProvider>
  );

beforeEach(() => update.mockReset());
describe('address location retry', () => {
  it('submits the saved address and reports a successful point', async () => {
    update.mockResolvedValue({ latitude: 50, longitude: 19 });
    renderRetry();
    fireEvent.click(screen.getByRole('button', { name: 'locationRetry' }));
    await screen.findByText('locationFound');
    expect(update).toHaveBeenCalledWith(
      {
        location: {
          address_city: 'Kraków',
          address_street: 'Długa 1',
          address_country: 'PL',
        },
      },
      { successFeedback: 'screen' }
    );
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('keeps retry available and explains when no point was found', async () => {
    update.mockResolvedValue({ latitude: null, longitude: null });
    renderRetry();
    fireEvent.click(screen.getByRole('button', { name: 'locationRetry' }));
    await screen.findByText('locationNotFound');
    expect(
      screen.getByRole('button', { name: 'locationRetry' })
    ).not.toHaveProperty('disabled', true);
  });
  it('reports an unexpected response error without claiming a location', async () => {
    update.mockResolvedValue({
      get latitude(): number {
        throw new Error('network failed');
      },
    });
    renderRetry();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'locationRetry' }));
    });
    await screen.findByText('locationRetryFailed');
    expect(screen.queryByText('locationFound')).toBeNull();
  });
  it('hides for incomplete address and disables while a save is pending', () => {
    const view = renderRetry({
      city: '',
      street: '',
      country: 'PL',
      disabled: false,
    });
    expect(screen.queryByRole('button')).toBeNull();
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <RetryAddressLocationMolecule
          city='Kraków'
          street=''
          country='PL'
          disabled
        />
      </QueryClientProvider>
    );
    expect(
      screen.getByRole('button', { name: 'locationRetry' })
    ).toHaveProperty('disabled', true);
  });
  it('does not show an old result after the address changes during the request', async () => {
    let resolve!: (value: { latitude: number; longitude: number }) => void;
    update.mockReturnValue(
      new Promise(r => {
        resolve = r;
      })
    );
    const client = new QueryClient();
    const view = render(
      <QueryClientProvider client={client}>
        <RetryAddressLocationMolecule
          city='Kraków'
          street=''
          country='PL'
          disabled={false}
        />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: 'locationRetry' }));
    view.rerender(
      <QueryClientProvider client={client}>
        <RetryAddressLocationMolecule
          city='Warszawa'
          street=''
          country='PL'
          disabled={false}
        />
      </QueryClientProvider>
    );
    resolve({ latitude: 50, longitude: 19 });
    await waitFor(() =>
      expect(
        screen
          .getByRole('button', { name: 'locationRetry' })
          .getAttribute('aria-busy')
      ).toBeNull()
    );
    expect(screen.queryByText('locationFound')).toBeNull();
  });
});
