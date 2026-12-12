import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import pl from '../../../../locales/pl/common.json';
import en from '../../../../locales/en/common.json';
import de from '../../../../locales/de/common.json';
import { FAQ_ITEMS } from '../../home/homePageData';
import { CalendarSceneMolecule } from './CalendarScene.molecule';

const LOCALES = { pl, en, de } as const;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function scene(locale: keyof typeof LOCALES) {
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={LOCALES[locale]}
      onError={error => {
        throw error;
      }}>
      <CalendarSceneMolecule />
    </NextIntlClientProvider>
  );
}

function show(locale: keyof typeof LOCALES) {
  render(scene(locale));
}

/** Freezes only the clock: timers stay real, so Testing Library keeps working. */
function setNow(iso: string) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(iso));
}

const text = (root: ParentNode, selector: string): string | undefined =>
  root.querySelector(selector)?.textContent ?? undefined;

function lookup(source: unknown, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (node, key) =>
        node !== null && typeof node === 'object'
          ? (node as Record<string, unknown>)[key]
          : undefined,
      source
    );
}

describe('home calendar scene', () => {
  it.each(Object.keys(LOCALES) as (keyof typeof LOCALES)[])(
    'is one picture with every string present in %s',
    locale => {
      show(locale);
      const picture = screen.getByRole('img', {
        name: LOCALES[locale].components.lpScenes.calendar.label,
      });
      // The drawn answers are not controls: nothing inside the picture can be pressed or focused.
      expect(within(picture).queryAllByRole('button')).toHaveLength(0);
      expect(picture.querySelectorAll('[tabindex], a, button')).toHaveLength(0);
    }
  );

  it('carries the chat scene client, so the story continues', () => {
    show('pl');
    const picture = screen.getByRole('img');
    const { chat, calendar } = pl.components.lpScenes;
    expect(picture.textContent).toContain(chat.clientName);
    expect(picture.textContent).toContain(calendar.requestNote);
    expect(picture.textContent).toContain(calendar.requestSession);
    // The app's request card shows name, time and note only: no session thumbnails.
    expect(picture.querySelectorAll('img')).toHaveLength(0);
    expect(picture.textContent).toContain(calendar.awaitingTitle);
    expect(picture.textContent).toContain(calendar.visit2Name);
    expect(picture.textContent).toContain(calendar.reminderTitle);
  });

  it('keeps the section copy and the calendar FAQ in every locale', () => {
    for (const messages of Object.values(LOCALES)) {
      const home = messages.pages.home;
      for (const key of [
        'calendarDemo.headline',
        'calendarDemo.lede',
        'calendarDemo.note',
        'calendarDemo.cta',
        ...FAQ_ITEMS.flatMap(item => [item.questionKey, item.answerKey]),
      ]) {
        expect(typeof lookup(home, key), key).toBe('string');
      }
    }
  });

  describe('dates relative to today', () => {
    // Per locale: tomorrow's heading and the request on the day after tomorrow at 10:00,
    // for Tuesday 10 March 2026 in the salon's zone.
    const EXPECTED = {
      pl: { heading: 'Środa, 11 marca', request: 'czw., 12 mar, 10:00' },
      en: { heading: 'Wednesday 11 March', request: 'Thu 12 Mar, 10:00' },
      de: { heading: 'Mittwoch, 11. März', request: 'Do., 12. März, 10:00' },
    } as const;

    it.each(Object.keys(EXPECTED) as (keyof typeof EXPECTED)[])(
      'shows tomorrow as the heading and the day after tomorrow at 10:00 in %s',
      locale => {
        setNow('2026-03-10T12:00:00Z');
        show(locale);
        const picture = screen.getByRole('img');
        expect(text(picture, '[class*="calendarWhen"]')).toBe(
          EXPECTED[locale].request
        );
        expect(picture.textContent).toContain(EXPECTED[locale].heading);
      }
    );

    it('follows the salon day, not UTC, across midnight', () => {
      // 23:30 UTC on 31 December is already 1 January in Warsaw: tomorrow is 2 January.
      setNow('2026-12-31T23:30:00Z');
      show('pl');
      const picture = screen.getByRole('img');
      expect(picture.textContent).toContain('Sobota, 2 stycznia');
      expect(text(picture, '[class*="calendarWhen"]')).toBe(
        'niedz., 3 sty, 10:00'
      );
    });

    it('server and hydration render use the fixed reference dates, whatever the clock says', () => {
      setNow('2031-07-01T08:00:00Z');
      const html = renderToString(scene('pl'));
      expect(html).toContain('Piątek, 11 grudnia');
      expect(html).toContain('sob., 12 gru, 10:00');
      expect(html).not.toContain('lipca');
    });
  });
});
