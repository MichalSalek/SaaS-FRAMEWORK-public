import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider, type AbstractIntlMessages } from 'next-intl';
import plMessages from '../../../locales/pl/common.json';
import { AppointmentsPageComposition } from './AppointmentsPage.composition';

const messages = plMessages as unknown as AbstractIntlMessages;

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  layoutTitle: vi.fn(),
  barTitle: vi.fn(),
}));

vi.mock('next/router', () => ({
  useRouter: () => ({ locale: 'pl', pathname: '/app/appointments' }),
}));
vi.mock('../../layouts/useAppRole', () => ({ useAppRole: mocks.role }));
vi.mock('../../layouts/useNativeRouter', () => ({
  useNativeRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('../../layouts/useAppBarTitle.composition', () => ({
  useAppBarTitle: mocks.barTitle,
}));
vi.mock('../../layouts/AppLayout.composition', () => ({
  AppLayoutComposition: (props: { title?: string; children: unknown }) => {
    mocks.layoutTitle(props.title);
    return <div>{props.children as never}</div>;
  },
}));
vi.mock('./StylistCalendar.organism', () => ({
  StylistCalendarOrganism: () => <p>calendar</p>,
}));
vi.mock('./ClientAppointments.organism', () => ({
  ClientAppointmentsOrganism: () => <p>mine</p>,
}));

afterEach(() => vi.clearAllMocks());

const show = () =>
  render(
    <NextIntlClientProvider locale='pl' messages={messages}>
      <AppointmentsPageComposition />
    </NextIntlClientProvider>
  );

describe('AppointmentsPageComposition title', () => {
  it('sets no title while the role is unresolved, so a stylist never sees "Twoje wizyty"', () => {
    mocks.role.mockReturnValue({ role: 'client', isRoleResolved: false });
    show();
    expect(mocks.layoutTitle).toHaveBeenCalledWith(undefined);
    expect(mocks.barTitle).toHaveBeenLastCalledWith(null);
    expect(screen.queryByText('calendar')).toBeNull();
    expect(screen.queryByText('mine')).toBeNull();
  });

  it('titles the stylist screen "Kalendarz" once the role is known', () => {
    mocks.role.mockReturnValue({ role: 'stylist', isRoleResolved: true });
    show();
    expect(mocks.layoutTitle).toHaveBeenCalledWith('Kalendarz');
    expect(mocks.barTitle).toHaveBeenLastCalledWith('Kalendarz');
    expect(screen.getByText('calendar')).toBeInTheDocument();
  });

  it('titles the client screen "Twoje wizyty" once the role is known', () => {
    mocks.role.mockReturnValue({ role: 'client', isRoleResolved: true });
    show();
    expect(mocks.layoutTitle).toHaveBeenCalledWith('Twoje wizyty');
    expect(mocks.barTitle).toHaveBeenLastCalledWith('Twoje wizyty');
    expect(screen.getByText('mine')).toBeInTheDocument();
  });
});
