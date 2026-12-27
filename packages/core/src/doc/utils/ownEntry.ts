/**
 * The entry an author's `name` picks from a plain-object table, or undefined.
 * A bare `table[name]` also finds what every object inherits, so a name such as
 * `constructor` would answer with a function.
 */
export function ownEntry<T>(table: Readonly<Record<string, T>>, name: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(table, name) ? table[name] : undefined;
}
