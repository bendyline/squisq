/** Slide transitions: the player's, as the nearest ones PowerPoint has. */

import type { Transition, TransitionDirection } from '@bendyline/squisq/schemas';
import { normalizeTransitionDirection, normalizeTransitionType } from '@bendyline/squisq/schemas';
import { NS_MC, NS_PML_2010 } from '../ooxml/namespaces.js';

/** The transition a heading's `{[… transition=pan]}` tag asks for. */
export function annotatedTransition(params: Record<string, string> = {}): Transition | undefined {
  const type = normalizeTransitionType(params.transition ?? '');
  if (!type) return undefined;
  const duration = Number.parseFloat(params.transitionDuration ?? '');
  return {
    type,
    ...(duration >= 0 ? { duration } : {}),
    direction: normalizeTransitionDirection(params.transitionDirection ?? '') ?? undefined,
  };
}

interface TransitionXml {
  xml: string;
}

/** The `p:transition` element of a slide, or nothing for a plain cut. */
export function buildTransitionXml(transition: Transition | undefined): string {
  if (!transition || transition.type === 'cut') return '';

  const child = buildTransitionChildXml(transition);
  const spd = pptxSpeedForDuration(transition.duration);
  return `<p:transition spd="${spd}">${child.xml}</p:transition>`;
}

function buildTransitionChildXml(transition: Transition): TransitionXml {
  const type = transition.type;
  switch (type) {
    case 'fade':
    case 'morph':
      return p('fade');
    case 'dissolve':
      return p('dissolve');
    case 'push':
      return p('push', ` dir="${sideDir(transition.direction)}"`);
    case 'slideLeft':
      return p('push', ` dir="l"`);
    case 'slideRight':
      return p('push', ` dir="r"`);
    case 'slideUp':
      return p('push', ` dir="u"`);
    case 'slideDown':
      return p('push', ` dir="d"`);
    case 'wipe':
      return p('wipe', ` dir="${sideDir(transition.direction)}"`);
    case 'split':
      return p('split', ` orient="${orientation(transition.direction)}" dir="out"`);
    case 'randomBars':
    case 'randomBar':
      return p('randomBar', ` dir="${orientation(transition.direction)}"`);
    case 'shape':
    case 'circle':
      return p('circle');
    case 'diamond':
      return p('diamond');
    case 'plus':
      return p('plus');
    case 'uncover':
    case 'pull':
      return p('pull', ` dir="${sideDir(transition.direction)}"`);
    case 'cover':
      return p('cover', ` dir="${sideDir(transition.direction)}"`);
    case 'checkerboard':
    case 'checker':
      return p('checker', ` dir="${orientation(transition.direction)}"`);
    case 'blinds':
      return p('blinds', ` dir="${orientation(transition.direction)}"`);
    case 'comb':
      return p('comb', ` dir="${orientation(transition.direction)}"`);
    case 'clock':
    case 'wheel':
      return p('wheel', ` spokes="4"`);
    case 'wheelReverse':
      return p14('wheelReverse');
    case 'newsflash':
      return p('newsflash');
    case 'random':
      return p('random');
    case 'strips':
      return p('strips', ` dir="${cornerDir(transition.direction)}"`);
    case 'wedge':
      return p('wedge');
    case 'zoom':
    case 'box':
      return p('zoom', ` dir="${transition.direction === 'out' ? 'out' : 'in'}"`);
    case 'flash':
      return p14('flash');
    case 'vortex':
    case 'orbit':
    case 'rotate':
      return p14('vortex');
    case 'switch':
    case 'cube':
      return p14('switch');
    case 'flip':
    case 'fallOver':
      return p14('flip');
    case 'ripple':
      return p14('ripple');
    case 'glitter':
    case 'prestige':
      return p14('glitter');
    case 'honeycomb':
      return p14('honeycomb');
    case 'prism':
      return p14('prism');
    case 'doors':
    case 'drape':
    case 'curtains':
      return p14('doors');
    case 'window':
      return p14('window');
    case 'shred':
    case 'fracture':
    case 'crush':
      return p14('shred');
    case 'ferris':
    case 'ferrisWheel':
      return p14('ferris');
    case 'flythrough':
    case 'flyThrough':
    case 'airplane':
    case 'origami':
      return p14('flythrough');
    case 'warp':
    case 'pageCurl':
    case 'pageCurlDouble':
    case 'pageCurlSingle':
    case 'peelOff':
      return p14('warp');
    case 'gallery':
      return p14('gallery');
    case 'conveyor':
      return p14('conveyor');
    case 'pan':
      return p14('pan', ` dir="${sideDir(transition.direction)}"`);
    case 'wind':
      return p14('pan');
    case 'reveal':
      // It goes left or right only: PowerPoint cannot open a file that says up or down.
      return p14('reveal', ` dir="${transition.direction === 'right' ? 'r' : 'l'}"`);
    default:
      return p('fade');
  }
}

/** The namespaces a slide declares when its transition uses the 2010 extension. */
export function transitionNamespaces(transitionXml: string): string {
  return transitionXml.includes('p14:')
    ? ` xmlns:mc="${NS_MC}" xmlns:p14="${NS_PML_2010}" mc:Ignorable="p14"`
    : '';
}

function p(tag: string, attrs: string = ''): TransitionXml {
  return { xml: `<p:${tag}${attrs}/>` };
}

function p14(tag: string, attrs: string = ''): TransitionXml {
  return { xml: `<p14:${tag}${attrs}/>` };
}

function pptxSpeedForDuration(duration: number | undefined): 'fast' | 'med' | 'slow' {
  if (duration != null && duration <= 0.5) return 'fast';
  if (duration != null && duration >= 1.2) return 'slow';
  return 'med';
}

function sideDir(direction: TransitionDirection | undefined): string {
  switch (direction) {
    case 'right':
      return 'r';
    case 'up':
      return 'u';
    case 'down':
      return 'd';
    case 'left':
    default:
      return 'l';
  }
}

function cornerDir(direction: TransitionDirection | undefined): string {
  switch (direction) {
    case 'right':
    case 'down':
      return 'rd';
    case 'up':
      return 'lu';
    case 'left':
    default:
      return 'ld';
  }
}

function orientation(direction: TransitionDirection | undefined): string {
  return direction === 'vertical' || direction === 'up' || direction === 'down' ? 'vert' : 'horz';
}
