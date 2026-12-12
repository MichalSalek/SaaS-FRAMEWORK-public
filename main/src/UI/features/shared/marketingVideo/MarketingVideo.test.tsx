import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketingVideoOrganism } from './MarketingVideo.organism';
import { trackMarketingVideo } from './marketingVideo.analytics';
import type * as VideoAnalytics from './marketingVideo.analytics';
import type { ResolvedMarketingVideo } from './marketingVideo.config';

vi.mock('next-intl', () => ({
  useTranslations:
    () => (key: string, values?: Record<string, string | number>) =>
      key === 'progressValue'
        ? `${values?.elapsed} of ${values?.total}`
        : values
          ? `${values.seconds} s`
          : key,
}));
vi.mock('./marketingVideo.analytics', async importOriginal => ({
  ...(await importOriginal<typeof VideoAnalytics>()),
  trackMarketingVideo: vi.fn(),
}));

const media: ResolvedMarketingVideo = {
  videoLanguage: 'en',
  captionLanguage: 'de',
  uiLanguage: 'de',
  asset: {
    id: 'kod-na-blacie',
    version: 'v1',
    approved: true,
    captionsBurnedIn: false,
    durationSeconds: 58,
    src: '/media/kod-na-blacie/approved-en.mp4',
    cover: {
      small: '/media/kod-na-blacie/cover-en-360.webp',
      large: '/media/kod-na-blacie/cover-en-540.webp',
    },
    captions: {
      en: '/media/kod-na-blacie/en.vtt',
      de: '/media/kod-na-blacie/de.vtt',
    },
  },
};
let intersection: IntersectionObserverCallback;
const disconnect = vi.fn();

class Observer {
  constructor(callback: IntersectionObserverCallback) {
    intersection = callback;
  }
  observe = vi.fn();
  disconnect = disconnect;
}

function videoElement() {
  const video = document.querySelector('video');
  if (!video) {
    throw new Error('video element not found');
  }
  return video as HTMLVideoElement;
}
function changedIntersection(isIntersecting: boolean) {
  act(() =>
    intersection(
      [{ isIntersecting } as IntersectionObserverEntry],
      {} as IntersectionObserver
    )
  );
}
function played(video: HTMLVideoElement, ranges: [number, number][]) {
  Object.defineProperty(video, 'duration', { configurable: true, value: 58 });
  Object.defineProperty(video, 'played', {
    configurable: true,
    value: {
      length: ranges.length,
      start: (index: number) => ranges[index]?.[0] ?? 0,
      end: (index: number) => ranges[index]?.[1] ?? 0,
    },
  });
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', Observer);
  Object.defineProperty(document, 'fullscreenElement', {
    configurable: true,
    get: () => null,
  });
  Object.defineProperty(document, 'pictureInPictureElement', {
    configurable: true,
    get: () => null,
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  Reflect.deleteProperty(document, 'fullscreenElement');
  Reflect.deleteProperty(document, 'pictureInPictureElement');
});

describe('on-demand marketing video', () => {
  it('has no source, track request or native autoplay before the visitor clicks', () => {
    render(<MarketingVideoOrganism media={media} />);
    const video = videoElement();
    expect(video.getAttribute('src')).toBeNull();
    expect(video.querySelector('track[src]')).toBeNull();
    expect(video.preload).toBe('none');
    expect(video.autoplay).toBe(false);
    expect(video.controls).toBe(false);
    expect(video.getAttribute('poster')).toBe(media.asset.cover.large);
    expect(screen.getByRole('button', { name: /playLabel/ })).toBeTruthy();
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });
  it('reads as a film before playback: title and play button on the cover, both gone once started', () => {
    render(<MarketingVideoOrganism media={media} />);
    const play = screen.getByRole('button', { name: /playLabel/ });
    expect(screen.getByText('coverTitle')).toBeTruthy();
    expect(play.contains(screen.getByText('coverTitle'))).toBe(true);
    expect(play.querySelector('svg')).not.toBeNull();
    expect(screen.getByText('0:00')).toBeTruthy();
    expect(screen.getByText('0:58')).toBeTruthy();
    fireEvent.click(play);
    expect(screen.queryByText('coverTitle')).toBeNull();
    expect(screen.queryByRole('button', { name: /playLabel/ })).toBeNull();
  });
  it('keeps the cover title away from the error state after a failed start', async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(
      new Error('blocked')
    );
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    await screen.findByRole('alert');
    expect(screen.queryByText('coverTitle')).toBeNull();
  });
  it('exposes native controls and keeps the poster while the first frame loads', () => {
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    const video = videoElement();
    expect(video.controls).toBe(true);
    expect(video.getAttribute('poster')).toBe(media.asset.cover.large);
    expect(screen.getByText('0:00')).toBeTruthy();
    expect(screen.getByText('0:58')).toBeTruthy();
  });
  it('shows actual media time and does not invent an unknown duration', () => {
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    const video = videoElement();
    expect(screen.getByText('0:00')).toBeTruthy();
    expect(screen.getByText('0:58')).toBeTruthy();

    Object.defineProperty(video, 'duration', { configurable: true, value: 30 });
    fireEvent.loadedMetadata(video);
    expect(screen.getByText('0:00')).toBeTruthy();
    expect(screen.getByText('0:30')).toBeTruthy();

    video.currentTime = 7;
    fireEvent.timeUpdate(video);
    expect(screen.getByText('0:07')).toBeTruthy();
    expect(screen.getByText('0:30')).toBeTruthy();

    Object.defineProperty(video, 'duration', {
      configurable: true,
      value: Infinity,
    });
    fireEvent.durationChange(video);
    expect(screen.getByText('0:58')).toBeTruthy();
  });
  it('hides the time bar on a playback error and allows retry', async () => {
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    const video = videoElement();
    fireEvent.error(video);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText('0:00')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
  it('starts the same element from a click anywhere on the cover', () => {
    render(<MarketingVideoOrganism media={media} />);
    const video = videoElement();
    fireEvent.click(
      document.querySelector('[data-marketing-cover-click]') as HTMLElement
    );
    expect(video.getAttribute('src')).toBe(media.asset.src);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
  });
  it('starts the same element from the click and selects DE captions over EN audio', () => {
    render(<MarketingVideoOrganism media={media} />);
    const video = videoElement();
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    expect(videoElement()).toBe(video);
    expect(video.getAttribute('src')).toBe(media.asset.src);
    expect(video.controls).toBe(true);
    expect(video.getAttribute('controlsList')).toBe(
      'nodownload noplaybackrate'
    );
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
    const germanTrack = video.querySelector('track[srclang="de"]');
    expect(germanTrack?.getAttribute('src')).toBe(
      '/media/kod-na-blacie/de.vtt'
    );
    expect(video.querySelector('track[default]')).toBeNull();
  });
  it('resets a playback-rate change and blocks the video context menu', () => {
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    const video = videoElement();
    video.playbackRate = 2;
    fireEvent.rateChange(video);
    expect(video.playbackRate).toBe(1);
    expect(fireEvent.contextMenu(video)).toBe(false);
  });
  it('exposes visibility only for the activated frame and clears the marker on unmount', () => {
    const view = render(<MarketingVideoOrganism media={media} />);
    const frame = screen.getByRole('group', { name: 'label' });
    expect(frame.hasAttribute('data-marketing-video')).toBe(true);
    expect(frame.getAttribute('data-in-view')).toBe('false');
    changedIntersection(true);
    expect(frame.getAttribute('data-in-view')).toBe('true');
    expect(
      document.querySelector(
        '[data-marketing-video][data-active][data-in-view="true"]'
      )
    ).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    expect(
      document.querySelector(
        '[data-marketing-video][data-active][data-in-view="true"]'
      )
    ).toBe(frame);
    changedIntersection(false);
    expect(frame.getAttribute('data-in-view')).toBe('false');
    view.unmount();
    expect(document.querySelector('[data-marketing-video]')).toBeNull();
  });
  it('pauses only when wholly offscreen and never automatically resumes', () => {
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    changedIntersection(true);
    expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
    changedIntersection(false);
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledOnce();
    changedIntersection(true);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
  });
  it('keeps user-initiated fullscreen playing when the inline frame is offscreen', () => {
    render(<MarketingVideoOrganism media={media} />);
    vi.spyOn(document, 'fullscreenElement', 'get').mockReturnValue(
      videoElement()
    );
    changedIntersection(false);
    expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
  });
  it('keeps iOS native fullscreen playing when the inline frame is offscreen', () => {
    render(<MarketingVideoOrganism media={media} />);
    Object.defineProperty(videoElement(), 'webkitDisplayingFullscreen', {
      configurable: true,
      value: true,
    });
    changedIntersection(false);
    expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
  });
  it('keeps picture-in-picture playing when the inline frame is offscreen', () => {
    render(<MarketingVideoOrganism media={media} />);
    const video = videoElement();
    Object.defineProperty(document, 'pictureInPictureElement', {
      configurable: true,
      get: () => video,
    });
    changedIntersection(false);
    expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
  });
  it('does not pause a hidden tab while native fullscreen is active', () => {
    render(<MarketingVideoOrganism media={media} />);
    const video = videoElement();
    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => video,
    });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(HTMLMediaElement.prototype.pause).not.toHaveBeenCalled();
  });
  it('pauses in a hidden tab and releases observers/playback on unmount', () => {
    const view = render(<MarketingVideoOrganism media={media} />);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledOnce();
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalledTimes(2);
  });
  it('ignores an AbortError caused by our own intersection pause', async () => {
    let rejectPlay: (reason?: unknown) => void = () => {};
    vi.mocked(HTMLMediaElement.prototype.play).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectPlay = reject;
        })
    );
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    changedIntersection(false);
    await act(async () => {
      rejectPlay(
        new DOMException('Playback interrupted by a pause', 'AbortError')
      );
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(
      vi
        .mocked(trackMarketingVideo)
        .mock.calls.filter(c => c[0] === 'marketing_video_error')
    ).toHaveLength(0);
  });
  it('keeps retry for an AbortError that our pause did not cause', async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(
      new DOMException('Playback aborted during load', 'AbortError')
    );
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    await screen.findByRole('alert');
  });
  it('allows a rejected play attempt to be retried', async () => {
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(
      new Error('blocked')
    );
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);
  });
  it('measures played ranges once per threshold rather than crediting seeks', () => {
    render(<MarketingVideoOrganism media={media} />);
    fireEvent.click(screen.getByRole('button', { name: /playLabel/ }));
    const video = videoElement();
    fireEvent.play(video);
    fireEvent.play(video);
    expect(
      vi
        .mocked(trackMarketingVideo)
        .mock.calls.filter(c => c[0] === 'marketing_video_started')
    ).toHaveLength(1);
    played(video, [
      [0, 3],
      [50, 51],
    ]);
    fireEvent.timeUpdate(video);
    expect(
      vi
        .mocked(trackMarketingVideo)
        .mock.calls.filter(c => c[0] === 'marketing_video_progress')
    ).toHaveLength(0);
    played(video, [[0, 29]]);
    fireEvent.timeUpdate(video);
    fireEvent.timeUpdate(video);
    expect(
      vi
        .mocked(trackMarketingVideo)
        .mock.calls.filter(c => c[0] === 'marketing_video_progress')
        .map(c => c[2]?.percent)
    ).toEqual([25, 50]);
    fireEvent.ended(video);
    fireEvent.ended(video);
    expect(
      vi
        .mocked(trackMarketingVideo)
        .mock.calls.filter(c => c[0] === 'marketing_video_ended')
    ).toHaveLength(1);
    expect(trackMarketingVideo).toHaveBeenCalledWith(
      'marketing_video_ended',
      media,
      { watched_percent: 50 }
    );
  });
});
