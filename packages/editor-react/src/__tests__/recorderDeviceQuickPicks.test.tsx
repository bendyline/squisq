/**
 * The microphone / camera pickers promoted out of "Advanced device settings".
 *
 * Each appears only when its source is enabled AND the machine has more than
 * one real device of that kind — so the common single-webcam, single-mic setup
 * gains no new chrome, while a multi-device rig gets the choice up front
 * instead of five fields deep in a disclosure.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RecorderModal } from '../recorder/RecorderModal';
import {
  FakeStream,
  FakeTrack,
  fakeDevice,
  fakeMediaProvider,
  stubRecorderGlobals,
} from './fakeMediaRecorder';

const mediaProvider = fakeMediaProvider();

/** One physical mic as Chromium reports it: two aliases plus the real entry. */
const ONE_MIC = [
  fakeDevice('default', 'audioinput', 'Default - Shure MV7+'),
  fakeDevice('communications', 'audioinput', 'Communications - Shure MV7+'),
  fakeDevice('shure', 'audioinput', 'Shure MV7+'),
];
const TWO_MICS = [...ONE_MIC, fakeDevice('webcam-mic', 'audioinput', 'Webcam mic', 'cam')];
const ONE_CAMERA = [fakeDevice('cam-built-in', 'videoinput', 'Built-in camera')];
const TWO_CAMERAS = [...ONE_CAMERA, fakeDevice('cam-usb', 'videoinput', 'USB camera', 'usb')];

let getUserMedia: ReturnType<typeof vi.fn>;

function mockDevices(devices: MediaDeviceInfo[]) {
  getUserMedia = vi.fn(async () => new FakeStream());
  Object.defineProperty(globalThis.navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia,
      getDisplayMedia: vi.fn(async () => new FakeStream([new FakeTrack('video')])),
      getSupportedConstraints: () => ({ deviceId: true }),
      enumerateDevices: vi.fn(async () => devices),
    },
  });
}

const quickPickMic = () => screen.queryByTestId('recorder-quick-pick-microphone');
const quickPickCamera = () => screen.queryByTestId('recorder-quick-pick-camera');

/** Render and let the initial `enumerateDevices()` promise settle. */
async function renderModal(initialMode: 'mic' | 'camera' | 'screen' = 'mic') {
  render(
    <RecorderModal initialMode={initialMode} mediaProvider={mediaProvider} onClose={vi.fn()} />,
  );
  await act(async () => {});
}

describe('RecorderModal — promoted device pickers', () => {
  it('exposes screen selection and region coordinates outside Advanced settings', async () => {
    mockDevices([]);
    await renderModal('screen');
    const advanced = screen.getByTestId('recorder-device-settings');
    expect(advanced.contains(screen.getByLabelText('Preferred surface'))).toBe(false);
    expect(advanced.contains(screen.getByLabelText('Capture area'))).toBe(false);
    fireEvent.change(screen.getByLabelText('Capture area'), { target: { value: 'region' } });
    expect((screen.getByLabelText('Region width (px)') as HTMLInputElement).value).toBe('1280');
    expect(advanced.contains(screen.getByLabelText('Left (px)'))).toBe(false);
    fireEvent.change(screen.getByLabelText('Capture area'), { target: { value: 'full' } });
    expect(screen.queryByLabelText('Left (px)')).toBeNull();
    fireEvent.change(screen.getByLabelText('Preferred surface'), { target: { value: 'window' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Choose screen or window' }));
    });
    expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        video: expect.objectContaining({ displaySurface: { ideal: 'window' } }),
      }),
    );
    expect(screen.getByRole('button', { name: 'Change screen or window' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Change screen or window' }));
    });
    expect(navigator.mediaDevices.getDisplayMedia).toHaveBeenCalledTimes(2);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    stubRecorderGlobals();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('stays hidden when the machine has only one microphone and one camera', async () => {
    mockDevices([...ONE_MIC, ...ONE_CAMERA]);
    await renderModal('camera');

    expect(screen.queryByTestId('recorder-device-quick-picks')).toBeNull();
    expect(quickPickMic()).toBeNull();
    expect(quickPickCamera()).toBeNull();
  });

  it('shows the microphone picker outside Advanced settings for a second mic', async () => {
    mockDevices(TWO_MICS);
    await renderModal('mic');

    const select = quickPickMic();
    expect(select).not.toBeNull();
    // Promoted means promoted: it is not inside the collapsed disclosure.
    expect(screen.getByTestId('recorder-device-settings').contains(select)).toBe(false);
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      'System default',
      'Shure MV7+',
      'Webcam mic',
    ]);
  });

  it('shows the camera picker only when a second camera exists', async () => {
    mockDevices([...ONE_MIC, ...TWO_CAMERAS]);
    await renderModal('camera');

    const select = quickPickCamera();
    expect(select).not.toBeNull();
    expect(screen.getByTestId('recorder-device-settings').contains(select)).toBe(false);
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual([
      'System default',
      'Built-in camera',
      'USB camera',
    ]);
  });

  it('hides each picker when its capture source is switched off', async () => {
    mockDevices([...TWO_MICS, ...TWO_CAMERAS]);
    await renderModal('camera');

    // `initialMode: 'camera'` starts with mic + camera both on.
    expect(quickPickMic()).not.toBeNull();
    expect(quickPickCamera()).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Camera' }));
    expect(quickPickMic()).not.toBeNull();
    expect(quickPickCamera()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Microphone' }));
    expect(quickPickMic()).toBeNull();
  });

  it('applies the promoted choice as an exact deviceId constraint on capture', async () => {
    mockDevices(TWO_MICS);
    await renderModal('mic');

    fireEvent.change(quickPickMic() as HTMLSelectElement, { target: { value: 'webcam-mic' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start preview' }));
    });

    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: expect.objectContaining({ deviceId: { exact: 'webcam-mic' } }),
      }),
    );
  });

  it('stays in lockstep with the same control inside Advanced settings', async () => {
    mockDevices(TWO_MICS);
    await renderModal('mic');

    fireEvent.click(screen.getByText('Advanced device settings'));
    const advanced = screen.getByLabelText('Recording microphone') as HTMLSelectElement;

    fireEvent.change(quickPickMic() as HTMLSelectElement, { target: { value: 'webcam-mic' } });
    expect(advanced.value).toBe('webcam-mic');

    fireEvent.change(advanced, { target: { value: 'shure' } });
    expect((quickPickMic() as HTMLSelectElement).value).toBe('shure');
  });
});
