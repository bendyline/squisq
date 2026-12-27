/**
 * `base`, or the first free `base-2`, `base-3`, … when it is taken. The result
 * is recorded in `used`: counting per base is not enough, because a label can
 * slug to a suffixed id of its own (`Step`, `Step`, `Step 2`).
 */
export function uniqueId(base: string, used: Set<string>): string {
  let id = base;
  for (let suffix = 2; used.has(id); suffix++) id = `${base}-${suffix}`;
  used.add(id);
  return id;
}
