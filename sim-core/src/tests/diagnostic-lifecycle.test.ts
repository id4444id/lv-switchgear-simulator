import { ConfigLoader } from '../config';
import { TrainingSession } from '../engine/TrainingSession';
import { SessionClock } from '../engine/SimulationClock';

test('100个诊断会话destroy取消待执行任务且不再通知旧回调', () => {
  jest.useFakeTimers();
  const logs = jest.spyOn(console, 'log').mockImplementation(() => {});
  const bundle = new ConfigLoader('./config-data').loadBundle('DX03');
  try {
    for (let n = 0; n < 100; n++) {
      let callbacks = 0, delayed = 0;
      const clock = new SessionClock(0);
      const session = new TrainingSession({ ...bundle, clock, mode: 'practice', onStateChange: () => callbacks++ }, `lifecycle-${n}`);
      session.start();
      session.runner.startGenerator(10000);
      clock.schedule(20000, () => delayed++);
      expect(clock.pendingCount()).toBeGreaterThan(0);
      session.destroy(); session.destroy();
      expect(clock.pendingCount()).toBe(0);
      const count = callbacks;
      jest.advanceTimersByTime(30000);
      expect(callbacks).toBe(count); expect(delayed).toBe(0);
      expect(() => session.resume()).toThrow(/已销毁/);
    }
    expect(jest.getTimerCount()).toBe(0);
  } finally { logs.mockRestore(); jest.useRealTimers(); }
});

// TrainingSession has onStateChange, not a subscribe/unsubscribe API. This test
// establishes post-destroy silence, not ownership or release of Bridge listeners.
