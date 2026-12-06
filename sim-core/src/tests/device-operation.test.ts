import { loadFrontendPure } from './helpers/loadFrontendPure';
const { DeviceOperationCoordinator, executeDeviceOperation, deviceOperations, runImmediateDeviceOperation } = loadFrontendPure('animation/deviceOperation.ts');
const deferred = () => { let resolve!: (value?: any) => void; const promise = new Promise(resolvePromise => { resolve = resolvePromise; }); return { promise, resolve }; };
const defaults = (deviceId = 'test-device') => ({ deviceId, action: 'CLOSE', owner: Symbol('owner'),
  isCurrent: () => true, validate: () => ({ allowed: true }), command: jest.fn(() => ({ success: true })) });

describe('G-01 设备操作租约、真实提交与取消', () => {
  test('同步锁在React渲染之前阻止跨面板重复开始，其他设备可独立操作', () => {
    const c = new DeviceOperationCoordinator();
    const token = c.begin('one', 'CLOSE');
    expect(c.begin('one', 'OPEN')).toBeNull();
    expect(c.begin('two', 'OPEN')).not.toBeNull();
    c.finish(token, 'COMPLETED');
    expect(c.begin('one', 'OPEN')).not.toBeNull();
  });

  test('阶段经历预检、交互、提交和完成，一次交互只提交一次', async () => {
    const c = new DeviceOperationCoordinator(), stages: string[] = [];
    c.subscribe(() => stages.push(c.getSnapshot('test-device').phase));
    const options = defaults();
    await expect(executeDeviceOperation(options, c)).resolves.toMatchObject({ success: true });
    expect(options.command).toHaveBeenCalledTimes(1);
    expect(stages).toEqual(['PRECHECK', 'INTERACTING', 'COMMITTING', 'COMPLETED']);
    expect(c.getSnapshot('test-device')).toMatchObject({ busy: false, committed: true });
  });

  test('动画等待期间条件变化，提交点复检拒绝，未提交视觉回收', async () => {
    const c = new DeviceOperationCoordinator(), barrier = deferred();
    const options = defaults();
    const validate = jest.fn().mockReturnValueOnce({ allowed: true }).mockReturnValue({ allowed: false, message: '已挂牌' });
    const restore = jest.fn();
    const running = executeDeviceOperation({ ...options, validate, interact: () => barrier.promise, cancelVisual: restore }, c);
    barrier.resolve();
    await expect(running).resolves.toMatchObject({ success: false, blocked: true, message: '已挂牌' });
    expect(options.command).not.toHaveBeenCalled(); expect(restore).toHaveBeenCalledTimes(1);
    expect(c.getSnapshot('test-device').phase).toBe('REJECTED');
  });

  test('取消释放未提交租约，旧回调完成不能解锁后续新操作', async () => {
    const c = new DeviceOperationCoordinator(), barrier = deferred(), options = defaults();
    const restore = jest.fn();
    const running = executeDeviceOperation({ ...options, interact: () => barrier.promise, cancelVisual: restore }, c);
    c.cancelOwner(options.owner);
    expect(c.getSnapshot(options.deviceId)).toMatchObject({ phase: 'CANCELLED', busy: false, committed: false });
    const next = c.begin(options.deviceId, 'NEW_ACTION');
    barrier.resolve(); await running;
    expect(options.command).not.toHaveBeenCalled();
    expect(restore).toHaveBeenCalledTimes(1);
    expect(c.getSnapshot(options.deviceId)).toMatchObject({ id: next.id, busy: true, action: 'NEW_ACTION' });
  });

  test('提交后再中断等待真实结果，不回退已提交事实，也不提前释放busy', async () => {
    const c = new DeviceOperationCoordinator(), acknowledgement = deferred(), options = defaults();
    const restore = jest.fn();
    const running = executeDeviceOperation({ ...options, command: () => acknowledgement.promise, cancelVisual: restore }, c);
    await Promise.resolve(); await Promise.resolve();
    c.cancelOwner(options.owner);
    expect(c.getSnapshot(options.deviceId)).toMatchObject({ busy: true, committed: true, phase: 'COMMITTING' });
    acknowledgement.resolve({ success: true, message: '实际已合闸' });
    await expect(running).resolves.toMatchObject({ success: true, message: '实际已合闸' });
    expect(restore).not.toHaveBeenCalled();
    expect(c.getSnapshot(options.deviceId)).toMatchObject({ busy: false, phase: 'COMPLETED' });
  });

  test('预检拒绝和异步异常都会释放租约，没有幽灵busy', async () => {
    const c = new DeviceOperationCoordinator(), options = defaults();
    await expect(executeDeviceOperation({ ...options, validate: () => ({ allowed: false, message: '条件不满足' }) }, c)).resolves.toMatchObject({ blocked: true });
    expect(options.command).not.toHaveBeenCalled();
    await expect(executeDeviceOperation({ ...options, interact: () => Promise.reject(new Error('视觉中断')) }, c)).resolves.toMatchObject({ success: false });
    expect(c.getSnapshot(options.deviceId).busy).toBe(false);
  });

  test('普通面板不能绕过异步操作租约，拥有该提交的回调能嵌套同一路径一次', async () => {
    const barrier = deferred(), id = 'shared-device';
    const immediate = jest.fn(() => ({ success: true }));
    const options = { ...defaults(id), interact: () => barrier.promise,
      command: () => runImmediateDeviceOperation(id, 'CLOSE', immediate) };
    const running = executeDeviceOperation(options);
    expect(runImmediateDeviceOperation(id, 'OTHER_ENTRY', immediate)).toMatchObject({ success: false, blocked: true });
    expect(immediate).not.toHaveBeenCalled();
    barrier.resolve(); await running;
    expect(immediate).toHaveBeenCalledTimes(1);
    expect(deviceOperations.getSnapshot(id).busy).toBe(false);
  });

  test('会话替换同步回收未提交姿态，旧异步收尾不会覆盖新会话视觉', async () => {
    const c = new DeviceOperationCoordinator(), barrier = deferred(), options = defaults();
    let pose = 'neutral';
    const running = executeDeviceOperation({ ...options,
      interact: async () => { pose = 'pressed'; await barrier.promise; },
      cancelVisual: () => { pose = 'neutral'; },
    }, c);
    expect(pose).toBe('pressed'); c.releaseSessionLeases();
    expect(pose).toBe('neutral'); c.begin(options.deviceId, 'NEW_SESSION'); pose = 'new';
    barrier.resolve(); await running; expect(pose).toBe('new'); expect(options.command).not.toHaveBeenCalled();
  });

  test('重复commit同一token被拒，原token不能提交到已替换的租约', () => {
    const c = new DeviceOperationCoordinator(), command = jest.fn();
    const token = c.begin('one', 'CLOSE');
    c.commit(token, command);
    expect(() => c.commit(token, command)).toThrow();
    c.finish(token, 'COMPLETED'); c.begin('one', 'OPEN');
    expect(() => c.commit(token, command)).toThrow();
    expect(command).toHaveBeenCalledTimes(1);
  });
});
