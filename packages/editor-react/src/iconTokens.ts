import { hasTemplate, isAccessoryBlockType } from '@bendyline/squisq/doc';
import { resolveIcon, type IconEntry } from '@bendyline/squisq/icons';

/** A bare block name (`{[list]}`) is a block tag to core, never an icon. */
const isBlockName = (token: string) => hasTemplate(token) || isAccessoryBlockType(token);

/** The icon that `{[token]}` draws in body text, or null when it stays text. */
export function resolveInlineIcon(token: string): IconEntry | null {
  return isBlockName(token) ? null : resolveIcon(token);
}
