import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import type { AbstractIntlMessages } from 'next-intl';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import plMessages from '../../../locales/pl/common.json';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { buildDaySlots } from './appointments.calendar.helpers';
import { AppointmentAwaitingOrganism } from './AppointmentAwaiting.organism';
import { AppointmentDayViewMolecule } from './AppointmentDayView.molecule';
import { AppointmentMonthGridMolecule } from './AppointmentMonthGrid.molecule';
import { ClientAppointmentsOrganism } from './ClientAppointments.organism';

const messages = plMessages as unknown as AbstractIntlMessages;

const mocks = vi.hoisted(() => ({
  windows: vi.fn(),
  counterparts: vi.fn(),
  mutate: vi.fn(),
  pending: new Set<string>(),
  router: {
    isReady: true,
    query: {} as Record<string, string>,
    pathname: '/app/appointments',
    replace: vi.fn(),
  },
}));

vi.mock('next/router', () => ({ useRouter: () => mocks.router }));
vi.mock('./hooks/useAppointmentsList', () => ({
  useClientAppointmentWindows: mocks.windows,
  useAppointmentsRange: () => ({
    appointments: [],
    awaitingMe: [],
    isLoading: false,
    isError: false,
    isFetching: false,
    isPlaceholderData: false,
    hasData: true,
    refetch: vi.fn(),
  }),
  useClientAppointments: vi.fn(),
}));
vi.mock('./hooks/useBookableCounterparts', () => ({
  useBookableCounterparts: mocks.counterparts,
}));
vi.mock('./hooks/useAppointmentMutations', () => ({
  useSetAppointmentStatus: () => ({ mutate: mocks.mutate, isPending: false }),
  usePendingStatusAppointmentIds: () => mocks.pending,
  useCreateAppointment: () => ({ mutate: vi.fn(), isPending: false }),
  useProposeAppointmentTime: () => ({ mutate: vi.fn(), isPending: false }),
}));

beforeAll(() => {
  // jsdom has no layout: the day view scrolls its target slot into view.
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  vi.clearAllMocks();
  mocks.router.query = {};
  mocks.pending = new Set<string>();
});

const visit = (over: Partial<AppointmentDto> = {}): AppointmentDto => ({
  id: 'a1',
  stylist_account_id: 'sa1',
  client_user_id: 'c1',
  my_side: 'STYLIST',
  counterpart: { id: 'c1', display_name: 'Anna Nowak', avatar_url: null },
  is_guest: false,
  guest_name: null,
  starts_at: '2026-12-09T09:30:00.000Z',
  duration_minutes: 60,
  note: null,
  session_id: null,
  status: 'CONFIRMED',
  proposed_by: 'STYLIST',
  cancelled_by: null,
  revision: 1,
  awaiting_me: false,
  pair_active: true,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  ...over,
});

const windowsResult = (over: Record<string, unknown> = {}) => ({
  appointments: [],
  awaitingMe: [],
  isLoading: false,
  isError: false,
  hasData: true,
  isLoadingMore: false,
  isErrorMore: false,
  retryMore: vi.fn(),
  canLoadMore: true,
  refetch: vi.fn(),
  ...over,
});

describe('AppointmentDayViewMolecule', () => {
  const baseProps = {
    dayKey: '2026-12-09',
    pastUntilMinutes: null,
    scrollToMinutes: 9 * 60,
    onBack: vi.fn(),
    onPlanDefault: vi.fn(),
    onPickSlot: vi.fn(),
    onSelectVisit: vi.fn(),
  };

  it('an empty day says so and offers every half hour of 07:00 to 20:30', () => {
    renderWithProviders(
      <AppointmentDayViewMolecule
        {...baseProps}
        slots={buildDaySlots([])}
        hasVisits={false}
      />,
      { messages }
    );
    expect(screen.getByText(/Brak wizyt tego dnia/)).toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: /^Zaplanuj wizytę na / })
    ).toHaveLength(28);
    fireEvent.click(
      screen.getByRole('button', { name: 'Zaplanuj wizytę na 07:30' })
    );
    expect(baseProps.onPickSlot).toHaveBeenCalledWith(7 * 60 + 30);
  });

  it('shows a visit in its slot, marks the slots it still covers and does not offer them', () => {
    // 10:30 to 12:00 Warsaw time (UTC+1 in December).
    const long = visit({
      starts_at: '2026-12-09T09:30:00.000Z',
      duration_minutes: 90,
      note: 'Hybryda',
    });
    renderWithProviders(
      <AppointmentDayViewMolecule
        {...baseProps}
        slots={buildDaySlots([long])}
        hasVisits
      />,
      { messages }
    );
    expect(screen.getByText('Anna Nowak')).toBeInTheDocument();
    expect(screen.getByText('Potwierdzona')).toBeInTheDocument();
    expect(screen.getByText('90 min')).toBeInTheDocument();
    expect(screen.getByText('Hybryda')).toBeInTheDocument();
    // The covered 11:00 and 11:30 slots collapse into ONE line that starts at 11:00.
    expect(screen.getAllByText('Anna Nowak, trwa do 12:00')).toHaveLength(1);
    expect(screen.queryByText('11:30')).not.toBeInTheDocument();
    expect(screen.getByText('11:00')).toBeInTheDocument();
    for (const taken of ['10:30', '11:00', '11:30']) {
      expect(
        screen.queryByRole('button', { name: `Zaplanuj wizytę na ${taken}` })
      ).not.toBeInTheDocument();
    }
    expect(
      screen.getByRole('button', { name: 'Zaplanuj wizytę na 12:00' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Anna Nowak/ }));
    expect(baseProps.onSelectVisit).toHaveBeenCalledWith(long);
  });

  it('offers no booking in the slots that are already past', () => {
    renderWithProviders(
      <AppointmentDayViewMolecule
        {...baseProps}
        slots={buildDaySlots([])}
        hasVisits={false}
        pastUntilMinutes={12 * 60}
      />,
      { messages }
    );
    expect(
      screen.queryByRole('button', { name: 'Zaplanuj wizytę na 12:00' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Zaplanuj wizytę na 12:30' })
    ).toBeInTheDocument();
  });
});

describe('AppointmentMonthGridMolecule', () => {
  it('counts CONFIRMED and PENDING visits per day, marks a waiting one and today', () => {
    const byDay = new Map<string, AppointmentDto[]>([
      [
        '2026-12-09',
        [
          visit({ id: 'v1' }),
          visit({ id: 'v2', status: 'PENDING', awaiting_me: true }),
          visit({ id: 'v3', status: 'CANCELLED' }),
        ],
      ],
    ]);
    const onSelectDay = vi.fn();
    renderWithProviders(
      <AppointmentMonthGridMolecule
        month={{ year: 2026, month: 12 }}
        todayKey='2026-12-07'
        selectedKey={null}
        byDay={byDay}
        isLoading={false}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onToday={vi.fn()}
        onSelectDay={onSelectDay}
      />,
      { messages }
    );
    const busy = screen.getByRole('button', {
      name: 'środa, 9 grudnia, 2 wizyty',
    });
    expect(within(busy).getByText('2')).toBeInTheDocument();
    fireEvent.click(busy);
    expect(onSelectDay).toHaveBeenCalledWith('2026-12-09');
    expect(
      screen.getByRole('button', {
        name: 'poniedziałek, 7 grudnia, brak wizyt',
      })
    ).toHaveAttribute('aria-current', 'date');
    expect(screen.getByRole('button', { name: 'Dziś' })).toBeInTheDocument();
  });

  it('is one tab stop and moves with the arrows, Home and End', () => {
    renderWithProviders(
      <AppointmentMonthGridMolecule
        month={{ year: 2026, month: 12 }}
        todayKey='2026-12-07'
        selectedKey={null}
        byDay={new Map()}
        isLoading={false}
        onPrev={vi.fn()}
        onNext={vi.fn()}
        onToday={vi.fn()}
        onSelectDay={vi.fn()}
      />,
      { messages }
    );
    const cells = screen.getAllByRole('gridcell');
    const stops = cells.filter(
      cell => cell.querySelector('button')?.getAttribute('tabindex') === '0'
    );
    expect(stops).toHaveLength(1);
    const today = screen.getByRole('button', {
      name: 'poniedziałek, 7 grudnia, brak wizyt',
    });
    expect(today).toHaveAttribute('tabindex', '0');
    today.focus();
    fireEvent.keyDown(today, { key: 'ArrowRight' });
    expect(document.activeElement).toHaveAccessibleName(/wtorek, 8 grudnia/);
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(document.activeElement).toHaveAccessibleName(/wtorek, 15 grudnia/);
    fireEvent.keyDown(document.activeElement as Element, { key: 'End' });
    expect(document.activeElement).toHaveAccessibleName(
      /niedziela, 20 grudnia/
    );
    fireEvent.keyDown(document.activeElement as Element, { key: 'Home' });
    expect(document.activeElement).toHaveAccessibleName(
      /poniedziałek, 14 grudnia/
    );
  });
});

describe('AppointmentAwaitingOrganism', () => {
  // The organism reads the clock to hide actions on requests that already started; pin it before
  // the fixture's starts_at so the suite does not depend on the day it runs.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-01T12:00:00.000Z'));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('draws nothing when no request waits', () => {
    const { container } = renderWithProviders(
      <AppointmentAwaitingOrganism items={[]} onOpen={vi.fn()} />,
      { messages }
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('confirms with the revision it was drawn from and offers another time', () => {
    const onOpen = vi.fn();
    const request = visit({
      id: 'r1',
      status: 'PENDING',
      awaiting_me: true,
      proposed_by: 'CLIENT',
      revision: 4,
      note: 'Pedicure',
    });
    renderWithProviders(
      <AppointmentAwaitingOrganism items={[request]} onOpen={onOpen} />,
      { messages }
    );
    expect(screen.getByText('Czekają na Ciebie')).toBeInTheDocument();
    expect(screen.getByText('Pedicure')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Potwierdź' }));
    expect(mocks.mutate).toHaveBeenCalledWith(
      { appointment_id: 'r1', revision: 4, action: 'CONFIRM' },
      expect.anything()
    );
    fireEvent.click(screen.getByRole('button', { name: 'Inny termin' }));
    expect(onOpen).toHaveBeenCalledWith(request, 'propose');
  });

  it('offers only "Odrzuć" for a request whose pair is gone', () => {
    const orphan = visit({
      id: 'r3',
      status: 'PENDING',
      awaiting_me: true,
      proposed_by: 'CLIENT',
      pair_active: false,
    });
    renderWithProviders(
      <AppointmentAwaitingOrganism items={[orphan]} onOpen={vi.fn()} />,
      { messages }
    );
    expect(screen.getByRole('button', { name: 'Odrzuć' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Potwierdź' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Inny termin' })).toBeNull();
  });

  it('marks every request with a command in flight as busy, not only the last one', () => {
    mocks.pending = new Set(['r4', 'r5']);
    const ask = (id: string) =>
      visit({
        id,
        status: 'PENDING',
        awaiting_me: true,
        proposed_by: 'CLIENT',
        note: id,
      });
    renderWithProviders(
      <AppointmentAwaitingOrganism
        items={[ask('r4'), ask('r5'), ask('r6')]}
        onOpen={vi.fn()}
      />,
      { messages }
    );
    const confirms = screen.getAllByRole('button', { name: 'Potwierdź' });
    expect(confirms.map(button => button.getAttribute('aria-busy'))).toEqual([
      'true',
      'true',
      null,
    ]);
  });

  it('asks before it declines', () => {
    const request = visit({
      id: 'r2',
      status: 'PENDING',
      awaiting_me: true,
      proposed_by: 'CLIENT',
    });
    renderWithProviders(
      <AppointmentAwaitingOrganism items={[request]} onOpen={vi.fn()} />,
      { messages }
    );
    fireEvent.click(screen.getByRole('button', { name: 'Odrzuć' }));
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect(screen.getByText('Odrzucić tę prośbę?')).toBeInTheDocument();
  });
});

describe('ClientAppointmentsOrganism states', () => {
  const stylists = [
    { pairId: 'p1', counterpartId: 'sa1', name: 'Ola', avatarUrl: null },
  ];
  const setup = (windows: unknown, options = stylists, loading = false) => {
    mocks.windows.mockReturnValue(windows);
    mocks.counterparts.mockReturnValue({
      options,
      isLoading: loading,
      isError: false,
    });
    return renderWithProviders(<ClientAppointmentsOrganism />, { messages });
  };

  it('shows a skeleton while the first read is in flight', () => {
    const { container } = setup(
      windowsResult({ isLoading: true, hasData: false })
    );
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByText('Nadchodzące')).not.toBeInTheDocument();
  });

  it('shows the error with a retry and no empty lists when the read failed', () => {
    const refetch = vi.fn();
    setup(windowsResult({ isError: true, hasData: false, refetch }));
    expect(
      screen.getByText('Nie udało się wczytać wizyt.')
    ).toBeInTheDocument();
    expect(screen.queryByText('Nie masz nadchodzących wizyt.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Spróbuj ponownie' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('says there is nothing when both lists are empty, and offers the request', () => {
    setup(windowsResult());
    expect(
      screen.getByText('Nie masz nadchodzących wizyt.')
    ).toBeInTheDocument();
    expect(
      screen.getByText('Tu pojawią się minione wizyty.')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Poproś o termin' })
    ).toBeInTheDocument();
  });

  it('says the stylists could not be read, with a retry, instead of "no stylists"', () => {
    const refetch = vi.fn();
    mocks.windows.mockReturnValue(windowsResult());
    mocks.counterparts.mockReturnValue({
      options: [],
      isLoading: false,
      isError: true,
      refetch,
    });
    renderWithProviders(<ClientAppointmentsOrganism />, { messages });
    expect(
      screen.getByText('Nie udało się wczytać stylistek.')
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Nie masz jeszcze stylistki do umówienia')
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Spróbuj ponownie' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('keeps the lists on screen while "show later" loads another window', () => {
    mocks.windows.mockImplementation(
      ({ direction }: { direction: 'future' | 'past' }) =>
        windowsResult({ isLoadingMore: direction === 'future' })
    );
    mocks.counterparts.mockReturnValue({
      options: stylists,
      isLoading: false,
      isError: false,
    });
    renderWithProviders(<ClientAppointmentsOrganism />, { messages });
    expect(
      screen.getByText('Nie masz nadchodzących wizyt.')
    ).toBeInTheDocument();
    const later = screen.getByRole('button', {
      name: /Pokaż późniejsze wizyty/,
    });
    expect(later).toHaveAttribute('aria-busy', 'true');
    expect(
      screen.getByRole('button', { name: /Pokaż starsze wizyty/ })
    ).not.toHaveAttribute('aria-busy');
  });

  it('says a failed "show later" read next to its button and retries only that window', () => {
    const retryMore = vi.fn();
    mocks.windows.mockImplementation(
      ({ direction }: { direction: 'future' | 'past' }) =>
        windowsResult({ isErrorMore: direction === 'future', retryMore })
    );
    mocks.counterparts.mockReturnValue({
      options: stylists,
      isLoading: false,
      isError: false,
    });
    renderWithProviders(<ClientAppointmentsOrganism />, { messages });
    expect(
      screen.getByText('Nie udało się wczytać kolejnych wizyt.')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Pokaż późniejsze wizyty/ })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Spróbuj ponownie' }));
    expect(retryMore).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole('button', { name: /Pokaż starsze wizyty/ })
    ).toBeInTheDocument();
  });

  it('opens the request sheet for the pair in the URL, then drops the parameters', () => {
    mocks.router.query = { new: '1', pair: 'p1', other: 'x' };
    setup(windowsResult());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(mocks.router.replace).toHaveBeenCalledWith(
      { pathname: '/app/appointments', query: { other: 'x' } },
      undefined,
      { shallow: true }
    );
  });

  it('without a connected stylist it points to pairing instead of a request button', () => {
    setup(windowsResult(), []);
    expect(
      screen.queryByRole('button', { name: 'Poproś o termin' })
    ).not.toBeInTheDocument();
    expect(
      screen.getByText('Nie masz jeszcze stylistki do umówienia')
    ).toBeInTheDocument();
  });

  it('splits upcoming from past and cancelled ones, each with its status', () => {
    const future = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const past = new Date(Date.now() - 5 * 86_400_000).toISOString();
    setup(
      windowsResult({
        appointments: [
          visit({
            id: 'f1',
            my_side: 'CLIENT',
            starts_at: future,
            note: 'Przyszła',
          }),
          visit({
            id: 'p1',
            my_side: 'CLIENT',
            starts_at: past,
            note: 'Minęła',
          }),
          visit({
            id: 'c1',
            my_side: 'CLIENT',
            starts_at: future,
            status: 'CANCELLED',
            note: 'Nie dojdzie do skutku',
          }),
        ],
      })
    );
    const upcoming = screen.getByRole('region', { name: 'Nadchodzące' });
    expect(within(upcoming).getByText('Przyszła')).toBeInTheDocument();
    expect(within(upcoming).queryByText('Nie dojdzie do skutku')).toBeNull();
    const earlier = screen.getByRole('region', { name: 'Minione i odwołane' });
    expect(within(earlier).getByText('Minęła')).toBeInTheDocument();
    expect(
      within(earlier).getByText('Nie dojdzie do skutku')
    ).toBeInTheDocument();
    expect(within(earlier).getByText('Odwołana')).toBeInTheDocument();
  });

  it('lists a request waiting for her above the lists', () => {
    const waiting = visit({
      id: 'w1',
      my_side: 'CLIENT',
      status: 'PENDING',
      awaiting_me: true,
      proposed_by: 'STYLIST',
      starts_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    });
    setup(windowsResult({ appointments: [waiting], awaitingMe: [waiting] }));
    expect(screen.getByText('Czekają na Ciebie')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Potwierdź' })
    ).toBeInTheDocument();
  });
});
