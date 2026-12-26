/** `table[key]` for a key from a document or file name, which may be `constructor`. */
export function lookUp(table: Readonly<Record<string, string>>, key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}
