import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { renderWithProviders } from '../../../test-utils/renderWithProviders';
import { mswServer } from '../../../test-utils/msw/server';
import type * as NativeUpdateModule from '../../../application/platform/native-update';

const harness = vi.hoisted(() => ({
  asPath: '/app',
  installed: null as null | { platform: 'android' | 'ios'; version: string },
  startNativeUpdate: vi.fn(() => Promise.resolve()),
}));

vi.mock('next/router', () => ({
  useRouter: () => ({ asPath: harness.asPath }),
}));

vi.mock('../../../application/platform/native-update', async importOriginal => {
  const actual = await importOriginal<typeof NativeUpdateModule>();
  return {
    ...actual,
    readInstalledNativeApp: () => Promise.resolve(harness.installed),
    startNativeUpdate: harness.startNativeUpdate,
  };
});

import { NativeUpdateGateComposition } from './NativeUpdateGate.composition';

const MESSAGES = {
  layout: {
    nativeUpdate: {
      title: 'Zaktualizuj',
      body: 'Stara wersja',
      button: 'Zaktualizuj teraz',
    },
  },
};

function serveConfig(over: Record<string, string> = {}) {
  mswServer.use(
    http.get('*/api/v1/runtime-config', () =>
      HttpResponse.json({
        event: 'PUBLIC_RUNTIME_CONFIG_FETCHED',
        data: {
          maintenanceMessage: '',
          maintenanceMode: false,
          verboseLogMode: false,
          nativeMinVersionAndroid: '2.1.0',
          nativeMinVersionIos: '',
          nativeUpdateUrl: '',
          ...over,
        },
      })
    )
  );
}

describe('NativeUpdateGateComposition', () => {
  beforeEach(() => {
    harness.asPath = '/app';
    harness.installed = { platform: 'android', version: '2.0.3' };
    harness.startNativeUpdate.mockClear();
  });

  it('blocks an outdated wrapper and runs the update on the button', async () => {
    serveConfig();
    renderWithProviders(<NativeUpdateGateComposition />, {
      messages: MESSAGES,
    });
    const button = await screen.findByRole('button', {
      name: 'Zaktualizuj teraz',
    });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    fireEvent.click(button);
    expect(harness.startNativeUpdate).toHaveBeenCalledWith('');
  });

  it('renders nothing for a current wrapper', async () => {
    serveConfig();
    harness.installed = { platform: 'android', version: '2.1.0' };
    const { container } = renderWithProviders(<NativeUpdateGateComposition />, {
      messages: MESSAGES,
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('renders nothing outside a native wrapper, with an empty minimum, or on the update page', async () => {
    serveConfig();
    harness.installed = null;
    const web = renderWithProviders(<NativeUpdateGateComposition />, {
      messages: MESSAGES,
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(web.container.querySelector('[role="alertdialog"]')).toBeNull();
    web.unmount();

    serveConfig({ nativeMinVersionAndroid: '' });
    harness.installed = { platform: 'android', version: '1.0.0' };
    const empty = renderWithProviders(<NativeUpdateGateComposition />, {
      messages: MESSAGES,
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(empty.container.querySelector('[role="alertdialog"]')).toBeNull();
    empty.unmount();

    serveConfig();
    harness.asPath = '/en/get-app?platform=android';
    const onTarget = renderWithProviders(<NativeUpdateGateComposition />, {
      messages: MESSAGES,
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(onTarget.container.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('fails soft when the config cannot be read', async () => {
    mswServer.use(
      http.get('*/api/v1/runtime-config', () =>
        HttpResponse.json(
          { event: 'GENERAL_ERROR', data: null },
          { status: 500 }
        )
      )
    );
    const { container } = renderWithProviders(<NativeUpdateGateComposition />, {
      messages: MESSAGES,
    });
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(container.querySelector('[role="alertdialog"]')).toBeNull();
  });
});
