import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { Block, Layer } from '@bendyline/squisq/schemas';

/** When the slide came up, and when each build step revealed since then was. */
interface Starts {
  blockId: string;
  shown: number;
  revealed: number;
  steps: ReadonlyMap<number, number>;
}

interface CountClockOptions {
  /** Off, every number stands at its final value. */
  running: boolean;
  block: Block;
  blockTime: number;
  /** How many build steps are on screen. */
  revealed: number;
  /** The delay at which each step's own entrances begin, by step. */
  stepDelays: ReadonlyMap<number, number>;
}

/** The seconds a `countUp` layer has been counting, on a slide whose `blockTime` stands still. */
function secondsCounted(
  layer: Layer,
  { shown, steps }: Starts,
  now: number,
  { blockTime, stepDelays }: Pick<CountClockOptions, 'blockTime' | 'stepDelays'>,
): number {
  const step = layer.buildStep;
  const revealedAt = step === undefined ? undefined : steps.get(step);
  if (step === undefined || revealedAt === undefined) return blockTime + (now - shown) / 1000;
  return (stepDelays.get(step) ?? 0) + (now - revealedAt) / 1000;
}

/**
 * The clock of numbers that count up on a slide stepped by hand. It starts when
 * the slide comes up, and again for each build step the presenter reveals, and
 * stops once every number has arrived.
 *
 * Without a clock (on the server, before the first layout, with motion off) a
 * number stands at its final value, so nothing but a live slide shows it half
 * counted.
 */
export function useCountClock(options: CountClockOptions): (layer: Layer) => number {
  const { running, block, blockTime, revealed, stepDelays } = options;
  const { id: blockId, layers } = block;
  const last = useRef<Starts | null>(null);
  const [clock, setClock] = useState<{ starts: Starts; now: number } | null>(null);

  useLayoutEffect(() => {
    const counting = (layers ?? []).filter((layer) => layer.animation?.type === 'countUp');
    if (!running || counting.length === 0) {
      last.current = null;
      setClock(null);
      return;
    }
    const begun = performance.now();
    // An edit of the slide on screen keeps its clock; another slide starts one.
    const before = last.current?.blockId === blockId ? last.current : null;
    const steps = new Map(before?.steps);
    for (let step = before?.revealed ?? revealed; step < revealed; step++) steps.set(step, begun);
    const starts: Starts = { blockId, shown: before?.shown ?? begun, revealed, steps };
    last.current = starts;

    let frame = 0;
    const tick = () => {
      const now = performance.now();
      setClock({ starts, now });
      const unfinished = counting.some(
        (layer) =>
          secondsCounted(layer, starts, now, { blockTime, stepDelays }) <
          // The duration `formatCountUp` gives a number without one.
          (layer.animation?.delay ?? 0) + (layer.animation?.duration ?? 1.5),
      );
      if (unfinished) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [running, blockId, layers, blockTime, revealed, stepDelays]);

  return useCallback(
    (layer: Layer) =>
      running && clock && clock.starts.blockId === blockId
        ? secondsCounted(layer, clock.starts, clock.now, { blockTime, stepDelays })
        : Infinity,
    [running, clock, blockId, blockTime, stepDelays],
  );
}
