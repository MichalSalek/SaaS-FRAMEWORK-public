import { describe, expect, it } from 'vitest';
import {
  buildGoogleCalendarUrl,
  DEFAULT_CALENDAR_DURATION_MINUTES,
  formatCalendarInstant,
  resolveCalendarDuration,
} from './appointment-calendar-link';

const parse = (url: string) => {
  const parsed = new URL(url);
  return {
    host: parsed.host,
    path: parsed.pathname,
    params: Object.fromEntries(parsed.searchParams),
  };
};

describe('buildGoogleCalendarUrl', () => {
  it('builds a template link with UTC start and end', () => {
    const url = buildGoogleCalendarUrl({
      title: 'Wizyta u Studio Ewy',
      details: 'Wizyta umówiona przez Nailfolio.',
      startsAt: new Date('2027-02-10T13:30:00.000Z'),
      durationMinutes: 90,
    });
    expect(url).toContain('&dates=20270210T133000Z/20270210T150000Z&');
    expect(parse(url)).toEqual({
      host: 'calendar.google.com',
      path: '/calendar/render',
      params: {
        action: 'TEMPLATE',
        text: 'Wizyta u Studio Ewy',
        dates: '20270210T133000Z/20270210T150000Z',
        details: 'Wizyta umówiona przez Nailfolio.',
      },
    });
  });

  it('defaults to 60 minutes when the duration is missing or not positive', () => {
    const base = {
      title: 'T',
      details: 'D',
      startsAt: new Date('2027-02-10T13:30:00.000Z'),
    };
    const expected = '20270210T133000Z/20270210T143000Z';
    expect(parse(buildGoogleCalendarUrl(base)).params['dates']).toBe(expected);
    expect(
      parse(buildGoogleCalendarUrl({ ...base, durationMinutes: 0 })).params[
        'dates'
      ]
    ).toBe(expected);
    expect(DEFAULT_CALENDAR_DURATION_MINUTES).toBe(60);
  });

  it('encodes a title with reserved characters and non-ASCII letters once', () => {
    const title = 'Wizyta u Ani & Kasi "Łódź" #1';
    const url = buildGoogleCalendarUrl({
      title,
      details: 'a=b&c',
      startsAt: new Date('2027-02-10T13:30:00.000Z'),
    });
    expect(url).not.toMatch(/text=[^&]*[ "#]/);
    expect(parse(url).params['text']).toBe(title);
    expect(parse(url).params['details']).toBe('a=b&c');
  });

  // Europe/Warsaw springs forward at 01:00 UTC on 2027-03-28. The link is an absolute UTC range, so
  // a visit across the change is neither an hour short nor an hour long.
  it('keeps the absolute length across the spring DST change', () => {
    // 01:30 CET (00:30 UTC) for 120 minutes ends at 03:30 CEST (01:30 UTC): 90 wall-clock minutes.
    const url = buildGoogleCalendarUrl({
      title: 'T',
      details: 'D',
      startsAt: new Date('2027-03-28T00:30:00.000Z'),
      durationMinutes: 120,
    });
    expect(parse(url).params['dates']).toBe(
      '20270328T003000Z/20270328T023000Z'
    );
  });

  it('keeps the absolute length across the autumn DST change', () => {
    // 02:30 CEST (00:30 UTC) for 120 minutes: 02:30 CET (01:30 UTC) is passed, the end is 04:30 CET.
    const url = buildGoogleCalendarUrl({
      title: 'T',
      details: 'D',
      startsAt: new Date('2027-10-31T00:30:00.000Z'),
      durationMinutes: 120,
    });
    expect(parse(url).params['dates']).toBe(
      '20271031T003000Z/20271031T023000Z'
    );
  });

  it('formats the instant without separators or milliseconds', () => {
    expect(formatCalendarInstant(new Date('2027-07-01T08:05:09.123Z'))).toBe(
      '20270701T080509Z'
    );
  });
});

describe('resolveCalendarDuration', () => {
  it.each([
    ['90', 90],
    [' 45 ', 45],
    [undefined, 60],
    ['', 60],
    ['0', 60],
    ['-30', 60],
    ['abc', 60],
  ] as const)('%j is %i minutes', (raw, minutes) => {
    expect(resolveCalendarDuration(raw)).toBe(minutes);
  });
});
