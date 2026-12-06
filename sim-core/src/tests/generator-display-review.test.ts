import { loadFrontendPure } from './helpers/loadFrontendPure';
const { generatorDisplay } = loadFrontendPure('config/deviceView.ts');
test.each([
  ['STOPPED','停机',false], ['STARTING','启动中',false], ['RUNNING_NOT_READY','运行中',false],
  ['READY','输出就绪',true], ['FAILED','启动失败',false],
])('review: %s phase owns generator display even when boolean aliases disagree', (phase, text, ready) => {
  const result = generatorDisplay({ phase, running: !ready, ready: !ready });
  expect(result.label).toContain(text); expect(result.ready).toBe(ready);
});
test('review: absent or future phase preserves the legacy bool display contract', () => {
  expect(generatorDisplay({ phase: 'FUTURE', running: false, ready: true })).toMatchObject({ label: '输出就绪', ready: true });
  expect(generatorDisplay({ running: true, ready: false }).label).toContain('尚未就绪');
});
