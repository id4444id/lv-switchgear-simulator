/** Node-only test harness for frontend pure TypeScript modules and relative imports. */
import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
export function loadFrontendPure<T = any>(relativePath: string, mocks: Record<string, unknown> = {}): T {
  const cache = new Map<string, { exports: any }>();
  function load(filename: string): any {
    const resolved = /\.tsx?$/.test(filename) ? filename : fs.existsSync(`${filename}.ts`) ? `${filename}.ts` : `${filename}.tsx`;
    const existing = cache.get(resolved);
    if (existing) return existing.exports;
    const module = { exports: {} as any };
    cache.set(resolved, module);
    const source = fs.readFileSync(resolved, 'utf8');
    const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    const localRequire = (id: string) => {
      if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
      if (id.endsWith('.css')) return {}; // Static markup contracts intentionally do not load layout styles.
      if (!id.startsWith('.')) throw new Error(`Pure frontend test module imported runtime dependency: ${id}`);
      return load(path.resolve(path.dirname(resolved), id));
    };
    new Function('require', 'module', 'exports', compiled)(localRequire, module, module.exports);
    return module.exports;
  }
  return load(path.resolve(__dirname, '../../../../frontend/src', relativePath)) as T;
}
