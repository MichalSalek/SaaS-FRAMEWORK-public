import { QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import plMessages from '../../../locales/pl/common.json';
import { makeTestQueryClient } from '../../../test-utils/renderWithProviders';
import { StylistCalendarOrganism } from './StylistCalendar.organism';

const messages = plMessages as unknown as AbstractIntlMessages;

const mocks = vi.hoisted(() => ({
  range: vi.fn(),
  router: {
    isReady: true,
    query: {},
    pathname: '/app/appointments',
    replace: vi.fn(),
  },
}));

vi.mock('next/router', () => ({ useRouter: () => mocks.router }));
vi.mock('./hooks/useAppointmentsList', () => ({
  useAppointmentsRange: mocks.range,
}));
vi.mock('./hooks/useBookableCounterparts', () => ({
  useBookableCounterparts: () => ({
    options: [],
    isLoading: false,
    isError: false,
  }),
}));
vi.mock('./hooks/useAppointmentMutations', () => ({
  useSetAppointmentStatus: () => ({ mutate: vi.fn(), isPending: false }),
  useCreateAppointment: () => ({ mutate: vi.fn(), isPending: false }),
  useProposeAppointmentTime: () => ({ mutate: vi.fn(), isPending: false }),
  usePendingStatusAppointmentIds: () => new Set<string>(),
}));

beforeAll(() => {
  // jsdom has no layout: the day view scrolls its target slot into view.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

const result = (over: Record<string, unknown> = {}) => ({
  appointments: [],
  awaitingMe: [],
  isLoading: false,
  isError: false,
  isFetching: false,
  isPlaceholderData: false,
  hasData: true,
  refetch: vi.fn(),
  ...over,
});

const client = makeTestQueryClient();

const tree = () => (
  <QueryClientProvider client={client}>
    <NextIntlClientProvider locale='pl' messages={messages}>
      <StylistCalendarOrganism />
    </NextIntlClientProvider>
  </QueryClientProvider>
);

const show = () => render(tree());

const monthCard = (container: HTMLElement) =>
  container.querySelector('section[aria-busy]');

describe('StylistCalendarOrganism month change', () => {
  it('claims an empty month only for data that belongs to that month', () => {
    mocks.range.mockReturnValue(result());
    const { container } = show();
    expect(monthCard(container)).toHaveAttribute('aria-busy', 'false');
    expect(
      screen.getByText(/W tym miesiącu nie ma jeszcze wizyt/)
    ).toBeInTheDocument();
  });

  it('is busy and silent about "no visits" while the previous month is still shown', () => {
    mocks.range.mockReturnValue(result({ isPlaceholderData: true }));
    const { container } = show();
    expect(monthCard(container)).toHaveAttribute('aria-busy', 'true');
    expect(
      screen.queryByText(/W tym miesiącu nie ma jeszcze wizyt/)
    ).toBeNull();
  });
});

describe('StylistCalendarOrganism "Zaplanuj wizytę" late in the evening', () => {
  const planFor = (utcNow: string) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(utcNow));
    mocks.range.mockReturnValue(result());
    show();
    fireEvent.click(
      screen.getByRole('button', { name: /^wtorek, 8 grudnia/i })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Zaplanuj wizytę' }));
  };

  it('offers the next half hour while one is left today', () => {
    planFor('2026-12-08T10:10:00Z');
    expect(
      within(screen.getByRole('dialog')).getByText('Wtorek, 8 grudnia')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /11:30/ })).toBeInTheDocument();
  });

  it('opens on the first slot of tomorrow after 23:00 instead of a time already past', () => {
    planFor('2026-12-08T22:40:00Z');
    expect(
      within(screen.getByRole('dialog')).getByText('Środa, 9 grudnia')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /07:00/ })).toBeInTheDocument();
    expect(screen.queryByText('Ten termin już minął.')).toBeNull();
  });
});

describe('StylistCalendarOrganism details sheet of a visit that disappears', () => {
  const request: AppointmentDto = {
    id: 'r1',
    stylist_account_id: 'sa1',
    client_user_id: 'c1',
    my_side: 'STYLIST',
    counterpart: { id: 'c1', display_name: 'Anna Nowak', avatar_url: null },
    is_guest: false,
    guest_name: null,
    starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    duration_minutes: 60,
    note: null,
    session_id: null,
    status: 'PENDING',
    proposed_by: 'CLIENT',
    cancelled_by: null,
    revision: 1,
    awaiting_me: true,
    pair_active: true,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  it('closes the sheet when settled data no longer holds the visit', async () => {
    mocks.range.mockReturnValue(result({ awaitingMe: [request] }));
    const view = render(tree());
    fireEvent.click(screen.getByRole('button', { name: 'Inny termin' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    mocks.range.mockReturnValue(result({ awaitingMe: [], isFetching: true }));
    view.rerender(tree());
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    mocks.range.mockReturnValue(result({ awaitingMe: [] }));
    view.rerender(tree());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
