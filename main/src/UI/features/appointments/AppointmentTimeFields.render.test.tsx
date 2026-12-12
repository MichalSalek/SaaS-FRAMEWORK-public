import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { AbstractIntlMessages } from 'next-intl';
import plMessages from '../../../locales/pl/common.json';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { AppointmentTimeFieldsMolecule } from './AppointmentTimeFields.molecule';

const messages = plMessages as unknown as AbstractIntlMessages;

const showPicker = vi.fn();
let original: unknown;

beforeEach(() => {
  original = (HTMLInputElement.prototype as { showPicker?: unknown })
    .showPicker;
  (HTMLInputElement.prototype as { showPicker?: unknown }).showPicker =
    showPicker;
});
afterEach(() => {
  (HTMLInputElement.prototype as { showPicker?: unknown }).showPicker =
    original;
  vi.clearAllMocks();
});

const setup = (over: { minutes?: number; heading?: boolean } = {}) => {
  const onChange = vi.fn();
  const view = renderWithProviders(
    <AppointmentTimeFieldsMolecule
      dayKey='2026-12-09'
      minutes={over.minutes ?? 14 * 60}
      onChange={onChange}
      heading={over.heading ?? false}
    />,
    { messages }
  );
  return { onChange, ...view };
};

describe('AppointmentTimeFieldsMolecule', () => {
  it('reads the time as 24-hour text and the day as a localized heading', () => {
    const { container } = setup();
    expect(
      screen.getByRole('button', { name: 'Godzina 14:00' })
    ).toHaveTextContent('14:00');
    expect(
      screen.getByRole('button', { name: 'Dzień Środa, 9 grudnia' })
    ).toBeInTheDocument();
    // Nothing the browser would print in its own locale ("02:00 PM", "12/09/2026") is on screen.
    expect(container.textContent).not.toMatch(/PM|AM|\d{2}\/\d{2}\/\d{4}/);
  });

  it('keeps the native fields only as hidden pickers, off the tab order', () => {
    const { container } = setup();
    const time = container.querySelector('input[type="time"]');
    const date = container.querySelector('input[type="date"]');
    expect(time).toHaveValue('14:00');
    expect(date).toHaveValue('2026-12-09');
    for (const field of [time, date]) {
      expect(field).toHaveAttribute('aria-hidden', 'true');
      expect(field).toHaveAttribute('tabindex', '-1');
    }
  });

  it('opens the native picker from the text buttons', () => {
    const { container } = setup();
    fireEvent.click(screen.getByRole('button', { name: /^Godzina/ }));
    expect(showPicker.mock.contexts[0]).toBe(
      container.querySelector('input[type="time"]')
    );
    fireEvent.click(screen.getByRole('button', { name: /^Dzień/ }));
    expect(showPicker.mock.contexts[1]).toBe(
      container.querySelector('input[type="date"]')
    );
  });

  it('steps by five minutes with the buttons', () => {
    const { onChange } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Później o 5 minut' }));
    expect(onChange).toHaveBeenLastCalledWith({
      dayKey: '2026-12-09',
      minutes: 14 * 60 + 5,
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Wcześniej o 5 minut' })
    );
    expect(onChange).toHaveBeenLastCalledWith({
      dayKey: '2026-12-09',
      minutes: 14 * 60 - 5,
    });
  });

  it('takes a time and a day chosen in the picker', () => {
    const { onChange, container } = setup();
    fireEvent.change(container.querySelector('input[type="time"]') as Element, {
      target: { value: '09:35' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      dayKey: '2026-12-09',
      minutes: 9 * 60 + 35,
    });
    fireEvent.change(container.querySelector('input[type="date"]') as Element, {
      target: { value: '2026-12-11' },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      dayKey: '2026-12-11',
      minutes: 14 * 60,
    });
  });

  it('keeps the day label for screen readers in the heading variant', () => {
    setup({ heading: true });
    expect(
      screen.getByRole('button', { name: 'Dzień Środa, 9 grudnia' })
    ).toBeInTheDocument();
  });
});
