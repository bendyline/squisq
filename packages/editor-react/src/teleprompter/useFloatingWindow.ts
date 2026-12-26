/**
 * React binding over {@link createFloatingWindowManager}: exposes the
 * current tier + portal target as state and guarantees the float closes
 * when the owning view unmounts (mode switch, Use-tab exit, shell
 * teardown).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createFloatingWindowManager,
  detectFloatTiers,
  type CanvasSink,
  type FloatingWindowManager,
} from './floatingWindow';
import type { FloatTier } from './types';

export interface FloatingWindowHandle {
  tier: FloatTier;
  isOpen: boolean;
  /** Non-docked tiers this browser supports, best first. */
  supportedTiers: FloatTier[];
  portalTarget: HTMLElement | null;
  canvasSink: CanvasSink | null;
  /** The last `open` got no window of any kind. */
  openFailed?: boolean;
  open: (preferredTier?: FloatTier) => Promise<void>;
  close: () => void;
}

const FLOAT_WIDTH = 380;
const FLOAT_HEIGHT = 540;

export function useFloatingWindow(styleCss: string): FloatingWindowHandle {
  const managerRef = useRef<FloatingWindowManager | null>(null);
  // Counts opens and closes, so an open that was called off is no failure.
  const requestRef = useRef(0);
  const [tier, setTier] = useState<FloatTier>('docked');
  const [openFailed, setOpenFailed] = useState(false);
  const supportedTiers = useMemo(() => detectFloatTiers().filter((t) => t !== 'docked'), []);

  // Made here, not while rendering: a disposed manager opens nothing more, and
  // StrictMode disposes the first one before the component is used.
  useEffect(() => {
    const manager = createFloatingWindowManager({ styleCss });
    managerRef.current = manager;
    const offChange = manager.on('tierchange', setTier);
    return () => {
      requestRef.current += 1;
      offChange();
      manager.dispose();
      managerRef.current = null;
    };
  }, [styleCss]);

  const open = useCallback(async (preferredTier?: FloatTier) => {
    const request = ++requestRef.current;
    setOpenFailed(false);
    const opened = await managerRef.current?.open({
      width: FLOAT_WIDTH,
      height: FLOAT_HEIGHT,
      title: 'Squisq Teleprompter',
      ...(preferredTier !== undefined ? { preferredTier } : {}),
    });
    if (opened === 'docked' && request === requestRef.current) setOpenFailed(true);
  }, []);

  const close = useCallback(() => {
    requestRef.current += 1;
    managerRef.current?.close();
  }, []);

  const manager = managerRef.current;
  return {
    tier,
    isOpen: manager?.isOpen ?? false,
    supportedTiers,
    portalTarget: manager?.getPortalTarget() ?? null,
    canvasSink: manager?.getCanvasSink() ?? null,
    openFailed,
    open,
    close,
  };
}
