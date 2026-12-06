import * as fs from 'fs';
import * as path from 'path';
const ts = require('typescript');
const source = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/hooks/cabinetGesture.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const model: any = {};
new Function('exports', js)(model);
const { pumpGesture, emptyGesture } = model;
test('完整往复才计数：重复下压、空回程不能充当多次行程', () => {
  expect(pumpGesture(false, 0, 'return')).toEqual({ pulled: false, count: 0, complete: false });
  const down = pumpGesture(false, 0, 'pull');
  expect(pumpGesture(down.pulled, down.count, 'pull')).toEqual(down);
  expect(pumpGesture(true, 0, 'return')).toEqual({ pulled: false, count: 1, complete: false });
});
test('第四次回程才完成，继续点击不会重复完成', () => {
  let state = { pulled: false, count: 0, complete: false };
  for (let i = 0; i < 4; i++) {
    state = pumpGesture(state.pulled, state.count, 'pull');
    expect(state.complete).toBe(false);
    state = pumpGesture(state.pulled, state.count, 'return');
    expect(state.complete).toBe(i === 3);
  }
  expect(pumpGesture(false, 4, 'return').complete).toBe(false);
});
test('新柜前会话不继承工具与未提交手势', () => {
  const a = emptyGesture(); a.door = true; a.keyStage = 'seated';
  expect(emptyGesture()).toMatchObject({ door: false, pulled: false, strokes: 0, keyStage: 'idle', lockPrepared: false });
});
