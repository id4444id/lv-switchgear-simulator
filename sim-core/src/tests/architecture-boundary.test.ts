import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
const root = path.resolve(__dirname, '..');

function runtimeImports(file: string): string[] {
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  return [...code.matchAll(/require\(["']([^"']+)["']\)/g)].map(match => match[1]);
}
function localFile(from: string, name: string) {
  const base = path.resolve(path.dirname(from), name);
  return [base + '.ts', base + '.tsx', path.join(base, 'index.ts')].find(fs.existsSync);
}
test('browser runtime graph does not pull filesystem, Node clocks or frontend into core', () => {
  const queue = [path.join(root, 'browser.ts')];
  const visited = new Set<string>();
  while (queue.length) {
    const file = queue.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    for (const name of runtimeImports(file)) {
      expect({ from: path.relative(root, file), forbidden: /^(?:node:|fs$|path$|crypto$|child_process$)/.test(name) }).toMatchObject({ forbidden: false });
      if (name.startsWith('.')) {
        const target = localFile(file, name);
        expect(target).toBeDefined();
        expect(target!.startsWith(root + path.sep)).toBe(true);
        queue.push(target!);
      }
    }
  }
  expect(visited.size).toBeGreaterThan(10);
});
test('home catalog stays independent of simulation and three-dimensional modules', () => {
  const file = path.resolve(root, '../../frontend/src/bridge/scenarioCatalog.ts');
  expect(runtimeImports(file)).toEqual([]);
});
