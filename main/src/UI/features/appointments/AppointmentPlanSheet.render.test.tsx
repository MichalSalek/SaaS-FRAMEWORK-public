import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { AbstractIntlMessages } from 'next-intl';
import type { AppointmentDto } from '@kernel/models/appointment/appointment.dto';
import plMessages from '../../../locales/pl/common.json';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { AppointmentPlanSheetOrganism } from './AppointmentPlanSheet.organism';
import { defaultRequestStart } from './appointments.calendar.helpers';
import { composeStartsAt } from './appointments.zone.helpers';

const messages = plMessages as unknown as AbstractIntlMessages;

const mocks = vi.hoisted(() => ({
  counterparts: vi.fn(),
  create: vi.fn(),
  range: vi.fn(),
}));

vi.mock('./hooks/useBookableCounterparts', () => ({
  useBookableCounterparts: mocks.counterparts,
}));
vi.mock('./hooks/useAppointmentMutations', () => ({
  useCreateAppointment: () => ({ mutate: mocks.create, isPending: false }),
}));
vi.mock('./hooks/useAppointmentsList', () => ({
  useAppointmentsRange: mocks.range,
}));

const initial = defaultRequestStart(new Date());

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

const clients = [
  { pairId: 'p1', counterpartId: 'c1', name: 'Anna Nowak', avatarUrl: null },
];
const stylists = [
  { pairId: 's1', counterpartId: 'sa1', name: 'Ola', avatarUrl: null },
  { pairId: 's2', counterpartId: 'sa2', name: 'Ewa', avatarUrl: null },
];

const setup = ({
  side = 'STYLIST',
  options = clients,
  isLoading = false,
  presetPairId = null,
  sessionId = null,
  appointments = [] as AppointmentDto[],
  loadDayVisits = false,
}: {
  side?: 'STYLIST' | 'CLIENT';
  options?: typeof clients;
  isLoading?: boolean;
  presetPairId?: string | null;
  sessionId?: string | null;
  appointments?: AppointmentDto[];
  loadDayVisits?: boolean;
} = {}) => {
  mocks.counterparts.mockReturnValue({ options, isLoading, isError: false });
  return renderWithProviders(
    <AppointmentPlanSheetOrganism
      open
      onOpenChange={vi.fn()}
      side={side}
      initial={initial}
      appointments={appointments}
      presetPairId={presetPairId}
      sessionId={sessionId}
      loadDayVisits={loadDayVisits}
    />,
    { messages }
  );
};

const save = () => screen.getByRole('button', { name: 'Zapisz wizytę' });

afterEach(() => {
  vi.clearAllMocks();
  mocks.range.mockReturnValue(rangeResult());
});
mocks.range.mockReturnValue(rangeResult());

describe('AppointmentPlanSheetOrganism with a preset pair', () => {
  it('cannot save while the pair is still loading, so no guest visit slips through', () => {
    setup({ options: [], isLoading: true, presetPairId: 'p1' });
    expect(save()).toBeDisabled();
    fireEvent.submit(document.querySelector('form') as HTMLFormElement);
    expect(mocks.create).not.toHaveBeenCalled();
    expect(screen.queryByText(/Anonimowa klientka nie dostanie/)).toBeNull();
  });

  it('saves for the preset client once the pair arrived', () => {
    setup({ presetPairId: 'p1' });
    expect(save()).toBeEnabled();
    fireEvent.click(save());
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ counterpart_id: 'c1' }),
      expect.anything()
    );
    expect(mocks.create.mock.calls[0]?.[0]).not.toHaveProperty('guest_name');
  });

  it('says so when the pair is missing or inactive, and does not fall back to a guest', () => {
    setup({ options: [], presetPairId: 'gone' });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Nie można umówić wizyty z tą osobą.'
    );
    expect(save()).toBeDisabled();
  });

  it('lets her choose a guest herself after the preset failed', () => {
    setup({ options: [], presetPairId: 'gone' });
    fireEvent.click(screen.getByRole('radio', { name: 'Anonimowa klientka' }));
    expect(save()).toBeEnabled();
  });

  it('does not book the only stylist when the requested pair is not among them', () => {
    setup({
      side: 'CLIENT',
      options: stylists.slice(0, 1),
      presetPairId: 'gone',
    });
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Nie można umówić wizyty z tą osobą.'
    );
    expect(
      screen.getByRole('button', { name: 'Wyślij prośbę' })
    ).toBeDisabled();
  });
});

describe('AppointmentPlanSheetOrganism as the client', () => {
  it('tells her to choose a stylist while several are connected and none is chosen', () => {
    setup({ side: 'CLIENT', options: stylists });
    expect(screen.getByText('Wybierz stylistkę.')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Wyślij prośbę' })
    ).toBeDisabled();
  });

  it('is ready at once with a single stylist', () => {
    setup({ side: 'CLIENT', options: stylists.slice(0, 1) });
    expect(screen.queryByText('Wybierz stylistkę.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Wyślij prośbę' })).toBeEnabled();
  });
});

describe('AppointmentPlanSheetOrganism linked to an inspiration session', () => {
  const send = () => screen.getByRole('button', { name: 'Wyślij prośbę' });

  it('locks the stylist to the one of the session and sends the link', () => {
    setup({
      side: 'CLIENT',
      options: stylists,
      presetPairId: 's2',
      sessionId: 'sess-1',
    });
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('Ewa')).toBeInTheDocument();
    expect(screen.getByText(/powiązana z tą sesją/)).toBeInTheDocument();
    fireEvent.click(send());
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ counterpart_id: 'sa2', session_id: 'sess-1' }),
      expect.anything()
    );
  });

  it('drops the session when the pair of the session is gone and she picks another stylist', () => {
    setup({
      side: 'CLIENT',
      options: stylists,
      presetPairId: 'gone',
      sessionId: 'sess-1',
    });
    fireEvent.change(screen.getByRole('combobox'), {
      target: { value: 'sa1' },
    });
    expect(screen.queryByText(/powiązana z tą sesją/)).toBeNull();
    fireEvent.click(send());
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({
      counterpart_id: 'sa1',
    });
    expect(mocks.create.mock.calls[0]?.[0]).not.toHaveProperty('session_id');
  });
});

describe('AppointmentPlanSheetOrganism when the requested pair does not exist', () => {
  it('shows the picker even for a single option so she can choose herself', () => {
    setup({
      side: 'CLIENT',
      options: stylists.slice(0, 1),
      presetPairId: 'gone',
    });
    const select = screen.getByRole('combobox');
    expect(select).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'sa1' } });
    expect(screen.getByRole('button', { name: 'Wyślij prośbę' })).toBeEnabled();
  });

  it('keeps the fixed name for a single stylist when nothing was requested', () => {
    setup({ side: 'CLIENT', options: stylists.slice(0, 1) });
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});

describe('AppointmentPlanSheetOrganism overlap on a screen without a calendar range', () => {
  const startsAt = composeStartsAt(initial.dayKey, initial.minutes) ?? '';
  const other: AppointmentDto = {
    id: 'o1',
    stylist_account_id: 'sa1',
    client_user_id: 'c9',
    my_side: 'STYLIST',
    counterpart: { id: 'c9', display_name: 'Basia', avatar_url: null },
    is_guest: false,
    guest_name: null,
    starts_at: startsAt,
    duration_minutes: 60,
    note: null,
    session_id: null,
    status: 'CONFIRMED',
    proposed_by: 'STYLIST',
    cancelled_by: null,
    revision: 1,
    awaiting_me: false,
    pair_active: true,
    created_at: startsAt,
    updated_at: startsAt,
  };

  it('reads the chosen day of the stylist and warns about her other visit', () => {
    mocks.range.mockReturnValue(rangeResult([other]));
    setup({ presetPairId: 'p1', loadDayVisits: true });
    const [range, enabled] = mocks.range.mock.calls[0] as [
      { from: string; to: string },
      boolean,
    ];
    expect(enabled).toBe(true);
    expect(range.from < startsAt && startsAt < range.to).toBe(true);
    expect(screen.getByRole('status')).toHaveTextContent(
      'W tym czasie masz już wizytę'
    );
    expect(screen.getByRole('status')).toHaveTextContent('Basia');
  });

  it('reads nothing extra when the screen already has its range', () => {
    mocks.range.mockReturnValue(rangeResult([other]));
    setup({ presetPairId: 'p1', appointments: [] });
    expect(mocks.range.mock.calls[0]?.[1]).toBe(false);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
