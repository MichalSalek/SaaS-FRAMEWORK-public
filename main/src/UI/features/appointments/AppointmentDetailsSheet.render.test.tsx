import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import type { AbstractIntlMessages } from 'next-intl';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import plMessages from '../../../locales/pl/common.json';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import {
  AppointmentDetailsSheetOrganism,
  type DetailsPanel,
} from './AppointmentDetailsSheet.organism';

const messages = plMessages as unknown as AbstractIntlMessages;

const mocks = vi.hoisted(() => ({ session: vi.fn(), range: vi.fn() }));

vi.mock(
  '../../../domain/session-container/sessionContainerIO.possibilities.api',
  () => ({ getSessionContainerById_IO: mocks.session })
);
vi.mock('./hooks/useAppointmentsList', () => ({
  useAppointmentsRange: mocks.range,
}));
vi.mock('./hooks/useAppointmentMutations', () => ({
  useSetAppointmentStatus: () => ({ mutate: vi.fn(), isPending: false }),
  useProposeAppointmentTime: () => ({ mutate: vi.fn(), isPending: false }),
}));

const rangeResult = (appointments: AppointmentDto[] = []) => ({
  appointments,
  awaitingMe: [],
  isLoading: false,
  isError: false,
  isFetching: false,
  isPlaceholderData: false,
  hasData: true,
  refetch: vi.fn(),
});

afterEach(() => {
  vi.clearAllMocks();
  mocks.range.mockReturnValue(rangeResult());
});
mocks.range.mockReturnValue(rangeResult());

const startsAt = new Date(Date.now() + 3 * 86_400_000).toISOString();

const request = (over: Partial<AppointmentDto> = {}): AppointmentDto => ({
  id: 'r1',
  stylist_account_id: 'sa1',
  client_user_id: 'c1',
  my_side: 'STYLIST',
  counterpart: { id: 'c1', display_name: 'Anna Nowak', avatar_url: null },
  is_guest: false,
  guest_name: null,
  starts_at: startsAt,
  duration_minutes: 60,
  note: null,
  session_id: null,
  status: 'PENDING',
  proposed_by: 'CLIENT',
  cancelled_by: null,
  revision: 1,
  awaiting_me: true,
  pair_active: true,
  created_at: startsAt,
  updated_at: startsAt,
  ...over,
});

const open = (
  appointment: AppointmentDto,
  initialPanel: DetailsPanel,
  loadDayVisits = false
) =>
  renderWithProviders(
    <AppointmentDetailsSheetOrganism
      appointment={appointment}
      open
      onOpenChange={vi.fn()}
      appointments={[]}
      initialPanel={initialPanel}
      loadDayVisits={loadDayVisits}
    />,
    { messages }
  );

describe('AppointmentDetailsSheetOrganism initial panel', () => {
  it('opens on the new-time panel when the stylist may set another time, saving it at once', () => {
    open(request(), 'propose');
    expect(screen.getByText('Nowy termin')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Zapisz nowy termin' })
    ).toBeInTheDocument();
    expect(
      screen.getByText('Klientka dostanie powiadomienie o tej wizycie.')
    ).toBeInTheDocument();
    expect(screen.queryByText(/Wyślij nowy termin/)).toBeNull();
  });

  it('shows the visit, not the new-time panel, when the pair is gone', () => {
    open(request({ pair_active: false }), 'propose');
    expect(screen.queryByText('Nowy termin')).toBeNull();
    expect(screen.getByRole('button', { name: 'Odrzuć' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Potwierdź' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Inny termin' })).toBeNull();
  });
});

describe('AppointmentDetailsSheetOrganism actions by side', () => {
  const confirmed = (over: Partial<AppointmentDto> = {}) =>
    request({
      status: 'CONFIRMED',
      proposed_by: 'STYLIST',
      awaiting_me: false,
      ...over,
    });

  it('the stylist changes the time of or cancels a confirmed visit', () => {
    open(confirmed(), 'view');
    expect(
      screen.getByRole('button', { name: 'Zmień termin' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Odwołaj wizytę' })
    ).toBeInTheDocument();
  });

  it('the stylist books another time for a client request, besides confirming and declining', () => {
    open(request(), 'view');
    expect(
      screen.getByRole('button', { name: 'Potwierdź' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Inny termin' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Odrzuć' })).toBeInTheDocument();
  });

  it('the client can only look at a confirmed visit and is told how to change it', () => {
    open(confirmed({ my_side: 'CLIENT' }), 'view');
    for (const name of ['Odwołaj wizytę', 'Wycofaj prośbę', 'Zmień termin']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByText(/Termin ustala stylistka/)).toBeInTheDocument();
  });

  it('the client withdraws her own request, with no way to propose a time', () => {
    open(request({ my_side: 'CLIENT', awaiting_me: false }), 'propose');
    expect(screen.queryByText('Nowy termin')).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Wycofaj prośbę' })
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Inny termin' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zmień termin' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Odwołaj wizytę' })).toBeNull();
  });
});

describe('AppointmentDetailsSheetOrganism link to the session of a request', () => {
  const linked = (over: Partial<AppointmentDto> = {}) =>
    request({ session_id: 'sess-1', ...over });

  it('links the stylist to the session once the backend lets her read it', async () => {
    mocks.session.mockResolvedValue({ session: { id: 'sess-1' } });
    open(linked(), 'view');
    const link = await screen.findByRole('link', {
      name: 'Z sesji inspiracji',
    });
    expect(link).toHaveAttribute('href', '/app/inbox/session/sess-1');
    expect(mocks.session).toHaveBeenCalledWith(
      { session_id: 'sess-1' },
      expect.objectContaining({ silentBusinessError: true })
    );
  });

  it('shows no link when the session is unreadable for her (unshared or deleted)', async () => {
    mocks.session.mockRejectedValue(new Error('403'));
    open(linked(), 'view');
    await waitFor(() => expect(mocks.session).toHaveBeenCalled());
    await waitFor(() =>
      expect(
        screen.queryByRole('link', { name: 'Z sesji inspiracji' })
      ).toBeNull()
    );
  });

  it('asks nothing and shows nothing for a request without a session or on the client side', () => {
    open(request(), 'view');
    open(linked({ my_side: 'CLIENT', awaiting_me: false }), 'view');
    expect(mocks.session).not.toHaveBeenCalled();
    expect(
      screen.queryByRole('link', { name: 'Z sesji inspiracji' })
    ).toBeNull();
  });
});

describe('AppointmentDetailsSheetOrganism overlap without a calendar range', () => {
  const other = request({
    id: 'o1',
    counterpart: { id: 'c9', display_name: 'Basia', avatar_url: null },
    status: 'CONFIRMED',
    awaiting_me: false,
  });

  it('reads the chosen day and warns about the stylist other visit', () => {
    mocks.range.mockReturnValue(rangeResult([other]));
    open(request(), 'propose', true);
    expect(mocks.range.mock.calls.at(-1)?.[1]).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent('Basia');
  });

  it('reads nothing extra when the caller already has its range', () => {
    open(request(), 'propose');
    expect(mocks.range.mock.calls.at(-1)?.[1]).toBe(false);
  });
});
