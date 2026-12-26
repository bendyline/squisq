/**
 * Icons barrel — subpath `@bendyline/squisq/icons`.
 */

export { ICONS } from './iconData.js';
export type { IconEntry, IconFamily } from './iconData.js';
export {
  resolveIcon,
  canonicalIconToken,
  looksLikeIconToken,
  suggestIcons,
  iconGlyph,
} from './resolve.js';
export type { IconSuggestion } from './resolve.js';
export {
  iconMarker,
  hasIconMarker,
  stripIconMarkers,
  splitIconMarkers,
  iconClass,
} from './inlineIconMarker.js';
export type { IconTextRun } from './inlineIconMarker.js';
