import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createQueryWrapper } from '../../../../test-utils/renderWithProviders';
import {
  useCreateAppointment,
  useProposeAppointmentTime,
  useSetAppointmentStatus,
} from './useAppointmentMutations';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  status: vi.fn(),
  propose: vi.fn(),
  track: vi.fn(),
}));
vi.mock(
  '../../../../domain/appointment/appointmentIO.possibilities.api',
  () => ({
    createAppointment_IO: mocks.create,
    setAppointmentStatus_IO: mocks.status,
    proposeAppointmentTime_IO: mocks.propose,
    listAppointments_IO: vi.fn(),
  })
);
vi.mock('../appointment-flow-tracking', () => ({
  trackAppointmentCreated: mocks.track,
  trackAppointmentStatus: mocks.track,
  trackAppointmentTimeChanged: mocks.track,
}));

describe('appointment commands and their flow steps', () => {
  it('track the returned visit on success only', async () => {
    const appointment = { id: 'a1', my_side: 'STYLIST' };
    mocks.create.mockResolvedValueOnce({ appointment });
    mocks.status.mockResolvedValueOnce({ appointment });
    mocks.propose.mockResolvedValueOnce({ appointment });
    const wrapper = createQueryWrapper();
    const create = renderHook(() => useCreateAppointment(), { wrapper });
    const status = renderHook(() => useSetAppointmentStatus(), { wrapper });
    const propose = renderHook(() => useProposeAppointmentTime(), { wrapper });
    act(() => create.result.current.mutate({} as never));
    act(() =>
      status.result.current.mutate({
        appointment_id: 'a1',
        revision: 1,
        action: 'CANCEL',
      })
    );
    act(() => propose.result.current.mutate({} as never));
    await waitFor(() => expect(mocks.track).toHaveBeenCalledTimes(3));
    expect(mocks.track).toHaveBeenNthCalledWith(1, appointment);
    expect(mocks.track).toHaveBeenNthCalledWith(2, 'CANCEL', appointment);
    expect(mocks.track).toHaveBeenNthCalledWith(3, appointment);

    mocks.track.mockClear();
    mocks.status.mockRejectedValueOnce(new Error('409'));
    act(() =>
      status.result.current.mutate({
        appointment_id: 'a1',
        revision: 1,
        action: 'CONFIRM',
      })
    );
    await waitFor(() => expect(status.result.current.isError).toBe(true));
    expect(mocks.track).not.toHaveBeenCalled();
  });
});
