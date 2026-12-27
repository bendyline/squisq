import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TransitionDirection, TransitionType } from '@bendyline/squisq/schemas';
import { TRANSITION_TYPES } from '@bendyline/squisq/schemas';
import { getAnimationStyle, getTransitionClass } from '../utils/animationUtils';

const transitionCss = readFileSync(
  resolve(process.cwd(), 'packages/react/src/styles/doc-animations.css'),
  'utf8',
);

const directionalTypes: TransitionType[] = [
  'cover',
  'pan',
  'pull',
  'push',
  'reveal',
  'strips',
  'uncover',
  'wipe',
];

const axisTypes: TransitionType[] = ['blinds', 'comb', 'randomBar', 'randomBars', 'split'];
const cardinalDirections = [
  'left',
  'right',
  'up',
  'down',
] as const satisfies readonly TransitionDirection[];
const axisDirections = ['horizontal', 'vertical'] as const satisfies readonly TransitionDirection[];

function collectGeneratedTransitionClasses(): string[] {
  const classNames = new Set<string>();

  for (const type of TRANSITION_TYPES) {
    if (type === 'cut') continue;
    classNames.add(getTransitionClass(type, true));
    classNames.add(getTransitionClass(type, false));
  }

  for (const type of directionalTypes) {
    for (const direction of cardinalDirections) {
      classNames.add(getTransitionClass(type, true, direction));
      classNames.add(getTransitionClass(type, false, direction));
    }
  }

  for (const type of axisTypes) {
    for (const direction of axisDirections) {
      classNames.add(getTransitionClass(type, true, direction));
      classNames.add(getTransitionClass(type, false, direction));
    }
  }

  return [...classNames].sort();
}

/** All `@keyframes <name>` defined in the stylesheet. */
function definedKeyframes(): Set<string> {
  const names = new Set<string>();
  for (const m of transitionCss.matchAll(/@keyframes\s+([A-Za-z0-9_-]+)/g)) {
    names.add(m[1]);
  }
  return names;
}

/**
 * Map each `.transition-<x>-(enter|exit)` selector to the keyframe its rule
 * animates. Parses top-level `selectors { body }` blocks and reads the first
 * identifier of the `animation:` shorthand. Returns null for a transition rule
 * with no `animation` property (itself a defect).
 */
function transitionRuleKeyframes(): Map<string, string | null> {
  const map = new Map<string, string | null>();
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let rule: RegExpExecArray | null;
  while ((rule = ruleRe.exec(transitionCss)) !== null) {
    const selectors = rule[1].split(',').map((s) => s.trim());
    const transitionSelectors = selectors.filter((s) =>
      /\.transition-[A-Za-z0-9-]+-(?:enter|exit)\b/.test(s),
    );
    if (transitionSelectors.length === 0) continue;
    const animMatch = rule[2].match(/animation:\s*([A-Za-z0-9_-]+)/);
    const keyframe = animMatch ? animMatch[1] : null;
    for (const selector of transitionSelectors) {
      const classMatch = selector.match(/\.(transition-[A-Za-z0-9-]+-(?:enter|exit))/);
      if (classMatch && !map.has(classMatch[1])) map.set(classMatch[1], keyframe);
    }
  }
  return map;
}

describe('transition keyframe integrity', () => {
  it('every transition rule animates a defined @keyframes (catches typos)', () => {
    const keyframes = definedKeyframes();
    const broken: string[] = [];
    for (const [selector, keyframe] of transitionRuleKeyframes()) {
      if (keyframe === null) broken.push(`${selector}: no animation property`);
      else if (!keyframes.has(keyframe)) broken.push(`${selector}: missing @keyframes ${keyframe}`);
    }
    expect(broken, broken.join('\n')).toEqual([]);
  });

  it('every masked entrance ends with the whole slide showing', () => {
    // A slideshow keeps the entrance class on the slide it has arrived at, so
    // a mask left on would hide part of the slide for good.
    const masked = [...transitionCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(
      ([, selector, body]) => /-enter\s*(?:,|$)/.test(selector) && /mask-image:/.test(body),
    );
    expect(masked.length).toBeGreaterThan(0);
    for (const [, selector, body] of masked) {
      const name = /animation:\s*(\w+)/.exec(body)![1];
      const start = transitionCss.indexOf(`@keyframes ${name} {`);
      const keyframes = transitionCss.slice(start, transitionCss.indexOf('\n}', start));
      const last = keyframes.slice(keyframes.search(/\b(?:to|100%) \{/));
      expect(last, `${selector.trim()} (${name})`).toMatch(/\bmask-image: none/);
    }
  });

  it('every slow-zoom pan moves, and rests under reduced motion', () => {
    const reduced = transitionCss.slice(transitionCss.indexOf('(prefers-reduced-motion: reduce)'));
    for (const panDirection of cardinalDirections) {
      const { className } = getAnimationStyle({ type: 'slowZoom', panDirection }, 0);
      const rule = new RegExp(`\\.${className} \\{\\s*animation:\\s*(\\w+)`).exec(transitionCss);
      expect(rule, className).not.toBeNull();
      const axis = /left|right/.test(panDirection) ? 'translateX' : 'translateY';
      const keyframes = transitionCss.split(`@keyframes ${rule![1]} {`)[1]?.split('\n}')[0];
      expect(keyframes, className).toContain(`${axis}(-5%) scale(1.12)`);
      expect(reduced, className).toContain(`.${className},`);
    }
  });

  it('every generated transition class resolves to a defined keyframe', () => {
    // Ties the function output to the CSS end-to-end: a class the player can
    // emit must have a rule, and that rule must animate a real keyframe.
    const keyframes = definedKeyframes();
    const rules = transitionRuleKeyframes();
    for (const className of collectGeneratedTransitionClasses()) {
      const keyframe = rules.get(className);
      expect(keyframe, `${className} has no transition rule`).toBeDefined();
      expect(keyframe, `${className} animates undefined keyframe ${keyframe}`).not.toBeNull();
      if (keyframe) expect(keyframes.has(keyframe), `${className} -> ${keyframe}`).toBe(true);
    }
  });
});
