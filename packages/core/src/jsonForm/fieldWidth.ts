/** How much of its group's row a field takes, by its `width` hint. */

import { resolveRef } from './pointer.js';
import type { SquisqAnnotatedSchema } from './types.js';

/** `full` unless the schema, or the one its `$ref` points to, asks for less. */
export function fieldWidth(
  schema: SquisqAnnotatedSchema,
  rootSchema: SquisqAnnotatedSchema,
): 'full' | 'half' | 'third' {
  const width = schema.squisq?.width ?? resolveRef(schema, rootSchema)?.squisq?.width;
  return width === 'half' || width === 'third' ? width : 'full';
}
