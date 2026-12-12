// tests/e2e/specs/24-booking.spec.ts
//
// Booking ("zapisy na wizytę", calendar) end to end, on the screens the stylist and the client use:
//   1. The stylist plans a GUEST visit by hand: month, then day, then a free slot, then the sheet.
//   2. The client asks for a time from the conversation header; the request is PENDING.
//   3. The stylist confirms it from "Czekają na Ciebie".
//   4. The client sees it as confirmed in "Moje wizyty" and can only look at it (no cancel button).
//   5. The stylist cancels it from her calendar (two taps).
//   6. The client sees it cancelled under "Minione i odwołane".
//
// DECISION: the BOOKING_ENABLED flag is switched on through the admin toggle in beforeAll and put back
// to its previous value in afterAll, so a run leaves the dev DB flag as it found it (default OFF). The
// pair of the two test users is built through the public API (issue-session, then claim-session), like
// the smoke suites do, and revoked at the end. LOCATORS: ARIA names only (tests/FRONTEND_TESTING.md).

import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { fetchDevLoginToken, loginViaDevToken } from '../helpers/auth';
import { apiCall } from '../helpers/api';
import { cleanupPairingsForToken } from '../helpers/cleanup';
import { E2E_ENV } from '../helpers/env';
import { ROUTES_API } from '../../../.shared-kernel/domain/routing/routing.config';

interface FlagRow {
  key: string;
  is_enabled: boolean;
}

interface ListedAppointment {
  id: string;
  status: string;
  revision: number;
  awaiting_me: boolean;
  starts_at: string;
  note: string | null;
}

const FLAG_KEY = 'booking_enabled';
// The guest visit goes on the 15th of next month at 10:00 (always in the future, never today's slot).
const GUEST_DAY = 15;
const GUEST_SLOT = '10:00';
// First paint after a cold navigation on the dev stack.
const SLOW = 240_000;

const setFlag = async (adminToken: string, enabled: boolean) =>
  apiCall(ROUTES_API.ADMIN_TOGGLE_FEATURE_FLAG, {
    method: 'POST',
    token: adminToken,
    body: { key: FLAG_KEY, is_enabled: enabled },
  });

const readFlag = async (adminToken: string): Promise<boolean> => {
  const result = await apiCall<{ data?: FlagRow[] }>(
    ROUTES_API.ADMIN_GET_FEATURE_FLAGS,
    { token: adminToken }
  );
  return (
    result.body.data?.find(flag => flag.key === FLAG_KEY)?.is_enabled === true
  );
};

/** Cancels every open appointment of the stylist in a wide window, so reruns start from a clean calendar. */
const cancelOpenAppointments = async (stylistToken: string) => {
  const from = new Date(Date.now() - 24 * 3600_000);
  for (let window = 0; window < 3; window += 1) {
    const start = new Date(from.getTime() + window * 60 * 24 * 3600_000);
    const end = new Date(start.getTime() + 60 * 24 * 3600_000);
    const listed = await apiCall<{
      data?: { appointments?: ListedAppointment[] };
    }>(
      `${ROUTES_API.APPOINTMENT_LIST}?from=${encodeURIComponent(start.toISOString())}&to=${encodeURIComponent(end.toISOString())}`,
      { token: stylistToken }
    );
    for (const appointment of listed.body.data?.appointments ?? []) {
      if (
        appointment.status === 'CONFIRMED' ||
        appointment.status === 'PENDING'
      ) {
        await apiCall(ROUTES_API.APPOINTMENT_SET_STATUS, {
          method: 'POST',
          token: stylistToken,
          body: {
            appointment_id: appointment.id,
            revision: appointment.revision,
            // A request the client made is answered with a decline; everything else is cancelled.
            action: appointment.awaiting_me ? 'DECLINE' : 'CANCEL',
          },
        }).catch(() => undefined);
      }
    }
  }
};

const CALENDAR_ZONE = 'Europe/Warsaw';
const REQUEST_NOTE = 'Zdejmowanie i nowa hybryda';

/** Year, month and day of an instant on the calendar's own clock (the app shows Warsaw time). */
const ymdInZone = (instant: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CALENDAR_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const pick = (type: string) =>
    Number(parts.find(part => part.type === type)?.value);
  return { year: pick('year'), month: pick('month'), day: pick('day') };
};

/** The start of the client's request as the stylist's list holds it (the next 62 days). */
const requestStart = async (stylistToken: string): Promise<Date> => {
  const from = new Date();
  const to = new Date(from.getTime() + 60 * 24 * 3600_000);
  const listed = await apiCall<{
    data?: { appointments?: ListedAppointment[] };
  }>(
    `${ROUTES_API.APPOINTMENT_LIST}?from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`,
    { token: stylistToken }
  );
  const found = listed.body.data?.appointments?.find(
    appointment =>
      appointment.note === REQUEST_NOTE && appointment.status === 'CONFIRMED'
  );
  expect(found, 'the confirmed request is in the stylist list').toBeDefined();
  return new Date(found?.starts_at ?? '');
};

const bottomNav = (page: Page) =>
  page.locator('nav', { has: page.locator('button[aria-current="page"]') });

test.describe('booking: stylist plans, client asks, stylist confirms or cancels, client only looks', () => {
  test.describe.configure({ mode: 'serial' });
  // The dev server hydrates a cold browser context slowly (10 s to over a minute measured while it
  // compiles and other sessions edit the tree), and every test below opens a new context, so the
  // default 30 s budget is too small.
  test.setTimeout(600_000);

  let adminToken = '';
  let stylistToken = '';
  let clientToken = '';
  let flagWasOn = false;
  let pairId = '';

  test.beforeAll(async () => {
    adminToken = await fetchDevLoginToken(E2E_ENV.USERS.ADMIN);
    stylistToken = await fetchDevLoginToken(E2E_ENV.USERS.STYLIST);
    clientToken = await fetchDevLoginToken(E2E_ENV.USERS.CLIENT);

    flagWasOn = await readFlag(adminToken);
    const toggled = await setFlag(adminToken, true);
    expect(toggled.ok, `flag toggle: ${JSON.stringify(toggled.body)}`).toBe(
      true
    );

    // An ACTIVE pair: the stylist issues a code, the client claims it.
    await cleanupPairingsForToken(stylistToken);
    const issued = await apiCall<{ data?: { token?: string } }>(
      ROUTES_API.PAIRING_SESSION_ISSUE,
      { method: 'POST', token: stylistToken, body: {} }
    );
    expect(issued.ok, `issue-session: ${JSON.stringify(issued.body)}`).toBe(
      true
    );
    const claimed = await apiCall(ROUTES_API.PAIRING_SESSION_CLAIM, {
      method: 'POST',
      token: clientToken,
      body: { token: issued.body.data?.token },
    });
    expect(claimed.ok, `claim-session: ${JSON.stringify(claimed.body)}`).toBe(
      true
    );

    const pairs = await apiCall<{ data?: { pairs?: Array<{ id: string }> } }>(
      ROUTES_API.PAIRING_GET_MY_PAIRS,
      { token: stylistToken }
    );
    pairId = pairs.body.data?.pairs?.[0]?.id ?? '';
    expect(pairId, 'the stylist sees the new pair').not.toBe('');
    await cancelOpenAppointments(stylistToken);
  });

  test.afterAll(async () => {
    await cancelOpenAppointments(stylistToken);
    await cleanupPairingsForToken(stylistToken);
    await setFlag(adminToken, flagWasOn);
  });

  test('stylist plans a guest visit: month, day, slot, sheet', async ({
    page,
    context,
  }) => {
    await loginViaDevToken(context, E2E_ENV.USERS.STYLIST);
    await page.goto('/app/appointments');

    await expect(
      page.getByRole('heading', { level: 1, name: 'Kalendarz' })
    ).toBeVisible({ timeout: SLOW });
    // With booking on, the calendar is a bottom tab and the raised "add photo" tab is gone.
    const nav = bottomNav(page);
    await expect(
      nav.getByRole('button', { name: 'Kalendarz', exact: true })
    ).toHaveAttribute('aria-current', 'page');
    await expect(
      nav.getByRole('button', { name: 'Dodaj', exact: true })
    ).toHaveCount(0);

    await page.getByRole('button', { name: 'Następny miesiąc' }).click();
    await page
      .getByRole('button', {
        name: new RegExp(`^[^,]+, ${GUEST_DAY} [^,]+, brak wizyt$`),
      })
      .click();
    await page
      .getByRole('button', { name: `Zaplanuj wizytę na ${GUEST_SLOT}` })
      .click();

    const sheet = page.getByRole('dialog', { name: 'Zaplanuj wizytę' });
    await expect(sheet).toBeVisible();
    await sheet.getByLabel('Imię lub nazwa (opcjonalnie)').fill('Ewa z ulicy');
    await sheet
      .getByLabel('Na co jest zapis')
      .fill('Hybryda, krótkie paznokcie');
    await expect(
      sheet.getByText('Anonimowa klientka nie dostanie powiadomienia.')
    ).toBeVisible();
    await sheet.getByRole('button', { name: 'Zapisz wizytę' }).click();

    // The sheet closes and the visit shows up in its slot, already confirmed (a guest has nobody to ask).
    await expect(sheet).toBeHidden();
    const row = page.getByRole('button', { name: /Ewa z ulicy/ });
    await expect(row).toBeVisible();
    await expect(row).toContainText('Potwierdzona');
  });

  test('client asks for a time from the conversation header', async ({
    page,
    context,
  }) => {
    await loginViaDevToken(context, E2E_ENV.USERS.CLIENT);
    await page.goto(`/app/messages/${pairId}`);

    // The thread's own "more" menu, not the bottom tab that opens the drawer.
    const threadMenu = page
      .getByRole('main')
      .getByRole('button', { name: 'Więcej' });
    await expect(threadMenu).toBeVisible({ timeout: SLOW });
    await threadMenu.click();
    await page.getByRole('menuitem', { name: 'Poproś o termin' }).click();

    // The entry intent (?new=1&pair=...) is dropped from the URL as soon as the sheet opens.
    await expect(page).toHaveURL(/\/app\/appointments(\?|$)/);
    const sheet = page.getByRole('dialog', { name: 'Poproś o termin' });
    await expect(sheet).toBeVisible({ timeout: SLOW });
    await expect(page).toHaveURL(/\/app\/appointments$/);
    await sheet.getByLabel('Na co jest zapis').fill(REQUEST_NOTE);
    await sheet.getByRole('button', { name: 'Wyślij prośbę' }).click();
    await expect(sheet).toBeHidden();

    // It waits for the stylist: the client sees it under "Nadchodzące" with the waiting status.
    await expect(
      page.getByRole('heading', { level: 1, name: 'Moje wizyty' })
    ).toBeVisible({ timeout: SLOW });
    await expect(
      page.getByRole('button', { name: /Zdejmowanie i nowa hybryda/ }).first()
    ).toContainText('Czeka na odpowiedź');
  });

  test('stylist confirms the request from "Czekają na Ciebie"', async ({
    page,
    context,
  }) => {
    await loginViaDevToken(context, E2E_ENV.USERS.STYLIST);
    await page.goto('/app/appointments');

    const awaiting = page.getByRole('region', { name: 'Czekają na Ciebie' });
    await expect(awaiting).toBeVisible({ timeout: SLOW });
    await expect(awaiting).toContainText('Zdejmowanie i nowa hybryda');
    await awaiting.getByRole('button', { name: 'Potwierdź' }).click();
    // Answered requests leave the list.
    await expect(awaiting).toBeHidden();
  });

  test('client sees it confirmed in "Moje wizyty" and can only look at it', async ({
    page,
    context,
  }) => {
    await loginViaDevToken(context, E2E_ENV.USERS.CLIENT);
    await page.goto('/app/appointments');

    const row = page
      .getByRole('button', { name: new RegExp(REQUEST_NOTE) })
      .first();
    await expect(row).toBeVisible({ timeout: SLOW });
    await expect(row).toContainText('Potwierdzona');

    await row.click();
    // The visit sheet is the dialog that carries the hint; the client has no action on a confirmed visit.
    const sheet = page
      .getByRole('dialog')
      .filter({ hasText: 'Termin ustala stylistka' });
    await expect(sheet).toBeVisible();
    for (const name of ['Odwołaj wizytę', 'Zmień termin', 'Inny termin']) {
      await expect(sheet.getByRole('button', { name })).toHaveCount(0);
    }
  });

  test('stylist cancels it from her calendar', async ({ page, context }) => {
    const start = await requestStart(stylistToken);
    const visitDay = ymdInZone(start);
    const today = ymdInZone(new Date());
    const monthsAhead =
      (visitDay.year - today.year) * 12 + (visitDay.month - today.month);

    await loginViaDevToken(context, E2E_ENV.USERS.STYLIST);
    await page.goto('/app/appointments');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Kalendarz' })
    ).toBeVisible({ timeout: SLOW });
    for (let step = 0; step < monthsAhead; step += 1) {
      await page.getByRole('button', { name: 'Następny miesiąc' }).click();
    }
    await page
      .getByRole('button', {
        name: new RegExp(`^[^,]+, ${visitDay.day} [^,]+, [1-9]\\d* wizy`),
      })
      .click();
    await page
      .getByRole('button', { name: new RegExp(REQUEST_NOTE) })
      .first()
      .click();

    const sheet = page.getByRole('dialog').filter({
      has: page.getByRole('button', { name: 'Odwołaj wizytę' }),
    });
    await expect(
      sheet.getByRole('button', { name: 'Zmień termin' })
    ).toBeVisible();
    await sheet.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    // Second tap: the question with the real button beside "Wróć".
    await sheet.getByRole('button', { name: 'Odwołaj wizytę' }).click();
    await expect(sheet).toBeHidden();
  });

  test('client sees the visit cancelled by the stylist', async ({
    page,
    context,
  }) => {
    await loginViaDevToken(context, E2E_ENV.USERS.CLIENT);
    await page.goto('/app/appointments');

    // Cancelled visits move to the "Minione i odwołane" list.
    const earlier = page.getByRole('region', { name: 'Minione i odwołane' });
    await expect(earlier).toContainText(REQUEST_NOTE, { timeout: SLOW });
    await expect(earlier).toContainText('Odwołana');
  });
});
