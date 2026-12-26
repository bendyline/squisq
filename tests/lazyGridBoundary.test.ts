import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

/** True when the declaration names only types, so nothing is loaded. */
function isTypeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(node)) {
    const names = node.exportClause;
    return (
      node.isTypeOnly ||
      (names !== undefined &&
        ts.isNamedExports(names) &&
        names.elements.every((element) => element.isTypeOnly))
    );
  }
  const clause = node.importClause;
  const bindings = clause?.namedBindings;
  return Boolean(
    clause?.isTypeOnly ||
    (!clause?.name &&
      bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.every((element) => element.isTypeOnly)),
  );
}

it('keeps every editor grid import behind a dynamic boundary', () => {
  const eager: string[] = [];
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name === '__tests__') continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        visit(path);
        continue;
      }
      if (!/\.tsx?$/.test(path)) continue;
      const source = readFileSync(path, 'utf8');
      // Parsing every file in the package costs seconds under a loaded
      // full-suite run; only a file naming the package can import it.
      if (!source.includes('@bendyline/squisq-grid-react')) continue;
      const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
      for (const node of file.statements) {
        if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue;
        const specifier = node.moduleSpecifier;
        if (
          specifier &&
          ts.isStringLiteral(specifier) &&
          specifier.text === '@bendyline/squisq-grid-react' &&
          !isTypeOnly(node)
        )
          eager.push(path);
      }
    }
  };
  visit('packages/editor-react/src');
  expect(eager).toEqual([]);
});
