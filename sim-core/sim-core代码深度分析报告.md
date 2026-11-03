# sim-core 代码深度分析报告

> **分析日期**: 2026-01-12  
> **分析范围**: 全部核心模块  
> **目的**: 识别逻辑错误、设计缺陷和改进机会

---

## 一、逻辑错误与缺陷

### 🔴 问题 1：电源可用性判断错误

**文件**: `PowerFlowSolver.ts` 第 113-127 行

```typescript
private isSourceActive(sourceId: string, state: GlobalState): boolean {
  switch (sourceId) {
    case 'SRC_T1':
      return state.sources.utilityA_ok;  // ← T1 和 T2 都用 utilityA_ok
    case 'SRC_T2':
      return state.sources.utilityA_ok;  // ← 相同
    case 'SRC_T3':
      return state.sources.utilityB_ok;  // ← T3 和 T4 都用 utilityB_ok
    case 'SRC_T4':
      return state.sources.utilityB_ok;  // ← 相同
    ...
  }
}
```

**问题**:
- T1-T4 四台变压器按此逻辑只有两路市电（A/B）
- 如果项目实际是两路 10KV 进线各带两台变压器，这个逻辑正确
- 但如果是四台独立变压器，则逻辑错误

**建议**: 确认实际电气设计，考虑增加 `utilityC_ok` / `utilityD_ok` 或改用 `T1_ok` / `T2_ok` 等独立标志。

---

### 🔴 问题 2：设备模型未被实际调用

**文件**: `models/*.ts` 全部

尽管定义了完整的设备模型类（`ACB_DRAWOUT`, `ATS_ASCO_BYPASS` 等），但在实际执行流程中 **从未实例化或调用**：

```typescript
// ScenarioRunner.executeAction() 中
const ruleResult = this.ruleEngine.evaluate(action, currentState);
if (!ruleResult.allowed) { return; }

// 直接调用 reducer，跳过了设备模型的前置条件检查！
const newState = reduce(currentState, action);
```

**影响**:
- `ACB_DRAWOUT.canClose()` 中的 `charged` 检查被绕过
- `ACB_DRAWOUT.canRackOut()` 中的 `contact == OPEN` 检查被绕过
- 设备模型类沦为"死代码"

**建议**: 在 `ScenarioRunner.executeAction()` 中，调用 reducer 前先执行设备模型的前置条件检查。

---

### 🔴 问题 3：reducer 中的异常处理不一致

**文件**: `reducers.ts`

部分 reducer 抛出异常，部分静默跳过：

```typescript
// reduceBreakerRackOut - 会抛异常
if (breaker.contact !== 'OPEN') {
  throw new Error(`Cannot rack out ${action.breakerId}: contact must be OPEN`);
}

// reduceBreakerOpen - 静默跳过
if (breaker) {
  breaker.contact = 'OPEN';  // 如果 breaker 不存在，什么都不做
}
```

**问题**: 不一致的错误处理会导致调试困难。

**建议**: 统一策略 - 要么全部抛异常，要么全部返回错误状态。

---

### 🔴 问题 4：RACK_IN 不检查 LOTO 状态

**文件**: `reducers.ts` 第 80-93 行

```typescript
export function reduceBreakerRackIn(state: GlobalState, action: BreakerAction): GlobalState {
  const breaker = newState.breakers[action.breakerId];
  if (breaker) {
    // 直接摇入，没有检查 tag_LOTO！
    if (breaker.pos === 'DISCONNECTED') {
      breaker.pos = 'TEST';
    }
  }
}
```

**问题**: LOTO 检查依赖 RuleEngine 的 R4 规则，但规则只对 `3AA6` 生效。其他带 LOTO 的断路器可能绕过检查。

**建议**: 在 reducer 中统一检查 `tag_LOTO`，或扩展 R4 规则覆盖所有 `ACB_DRAWOUT_WITH_LOTO` 类型设备。

---

### 🟡 问题 5：BFS 遍历的 visited 逻辑可能导致遗漏

**文件**: `PowerFlowSolver.ts` 第 188-189 行

```typescript
const visitKey = `${targetNode}-${sourceType}`;
if (visited.has(visitKey)) continue;
```

**问题**: 使用 `nodeId-sourceType` 作为 key，意味着同一节点可以被不同源多次访问。这对冲突检测有利，但可能导致：
- 如果源 A 先到达节点 X，源 B 后到达，节点 X 的 `activePath` 只记录源 A 的路径
- BFS 队列可能膨胀（同一节点多次入队）

**建议**: 考虑分离"首次可达"和"冲突检测"的遍历逻辑。

---

### 🟡 问题 6：RuleEngine 动作别名处理重复

**文件**: `RuleEngine.ts` 第 51-57 行 和 第 108-119 行

```typescript
// buildContext 中做了一次转换
if (actionType === 'BREAKER_RACK_IN') actionType = 'RACK_IN' as any;

// ruleApplies 中又做了一次检查
if (ruleAction === 'RACK_IN' && context.action === 'BREAKER_RACK_IN') return true;
```

**问题**: 逻辑重复，如果只改一处会导致 bug。

**建议**: 只在一处做标准化，移除重复代码。

---

### 🟡 问题 7：场景事件定时器未真正实现

**文件**: `ScenarioRunner.ts` 第 82-105 行

```typescript
private processScheduledEvents(): void {
  const elapsed = Date.now() - this.startTime;
  for (const event of this.eventQueue) {
    if (event.afterParam && this.scenario.parameters[event.afterParam]) {
      const delay = this.scenario.parameters[event.afterParam];
      if (elapsed >= delay) {
        shouldTrigger = true;
      }
    }
  }
}
```

**问题**: 
- 没有 `setInterval` 或 `setTimeout` 持续调用 `processScheduledEvents()`
- `elapsed` 只在调用时计算一次，不会自动更新
- 依赖外部代码定期调用

**建议**: 添加 `tick()` 方法或使用定时器机制。

---

### 🟡 问题 8：KEY_INSERT 不验证设备类型

**文件**: `reducers.ts` 中的 `reduceKeyInsert`

```typescript
// Verify device is in linkedDevices
if (!key.linkedDevices.includes(action.deviceId)) {
  throw new Error(`钥匙 ${action.keyId} 不适用于设备 ${action.deviceId}`);
}
```

**问题**: 只检查 `linkedDevices` 列表，但不验证设备是否是断路器。如果误传开关 ID，可能导致状态不一致。

**建议**: 增加设备类型验证。

---

### 🟡 问题 9：ATS 反送方向判断硬编码

**文件**: `PowerFlowSolver.ts` 第 320-321 行

```typescript
const isBackfeed = nodeId === 'BUS3' &&
  (nodeState.source === SourceType.GEN || ...);
```

**问题**: 硬编码 `BUS3` 作为反送判断，不支持其他拓扑配置。

**建议**: 基于拓扑定义动态判断反送方向。

---

## 二、设计缺陷

### 1. JSON 深拷贝性能问题

**位置**: `reducers.ts` 和 `StateStore.ts`

```typescript
function cloneState(state: GlobalState): GlobalState {
  return JSON.parse(JSON.stringify(state));
}
```

**问题**: 每次状态修改都执行完整深拷贝，性能开销大。

**建议**: 使用 `immer` 库或 `structuredClone`（Node 17+）。

---

### 2. 钥匙状态未初始化

**位置**: `StateStore.ts` 的 `initFromTopology()`

```typescript
initFromTopology(topology: TopologyConfig): void {
  // 初始化 nodes、devices...
  // 但没有初始化 keys！
}
```

**问题**: `GlobalState.keys` 永远为空对象，钥匙联锁功能无法工作。

**建议**: 在 topology 或单独配置文件中定义钥匙，并在初始化时加载。

---

### 3. ConfigLoader 场景 ID 硬编码

**位置**: `ConfigLoader.ts` 第 51-56 行

```typescript
const scenarioFiles: Record<string, string> = {
  'S1_T1_MAINT_TO_T2': 'scenario_S1_T1_to_T2.json',
  'S2_T4_MAINT_TO_T3': 'scenario_S2_T4_to_T3.json',
  ...
};
```

**问题**: 添加新场景需要修改代码。

**建议**: 扫描目录或使用 manifest.json 动态发现场景文件。

---

### 4. LoadManager 母线归属推断不可靠

**位置**: `LoadManager.ts` 第 50-54 行

```typescript
const busNumber = panelId.charAt(0); // "1AA12" → "1" → "BUS1"
this.panelToBusMap.set(panelId, `BUS${busNumber}`);
```

**问题**: 依赖命名约定，不适用于非标准命名（如 "SPDA1"）。

**建议**: 在 topology 或 loads 配置中显式定义 panel → bus 映射。

---

### 5. 违规计分未区分"尝试被阻止"和"实际违规"

**位置**: `ScenarioRunner.ts` 第 168-176 行

```typescript
if (!ruleResult.allowed) {
  const violation = this.ruleEngine.createViolation(ruleResult, action);
  if (violation) {
    this.violations.push(violation);
    this.applyViolationPenalty(violation);  // 被阻止也扣分
  }
}
```

**问题**: 规则成功阻止了危险操作，本应是正面效果，却被记为违规并扣分。

**建议**: 区分"尝试违规"（被阻止，不扣分或少扣）和"实际违规"（如果规则是 WARNING 级别允许执行）。

---

### 6. 缺少回路级开关控制

**位置**: 整体架构

当前只建模了主开关（进线、母联、ATS），但抽屉柜的单个回路开关未建模。

**影响**: 无法模拟减载操作（切除 L2 回路）。

**建议**: 扩展拓扑定义，增加回路级开关节点。

---

## 三、潜在风险

| 风险 | 严重性 | 说明 |
|:-----|:-------|:-----|
| **状态不一致** | 🔴 高 | 设备模型和 reducer 逻辑重复，可能产生分歧 |
| **钥匙功能失效** | 🔴 高 | keys 未初始化，钥匙动作会静默失败 |
| **内存泄漏** | 🟡 中 | 快照无限累积，无自动清理机制 |
| **多线程安全** | 🟡 中 | 全局状态无锁保护，多人在线时可能冲突 |
| **规则评估失败静默** | 🟡 中 | JSON-Logic 错误被 catch 后返回 false（不阻止），可能放过危险操作 |

---

## 四、改进建议汇总

### 🔴 高优先级（影响核心功能）

1. **集成设备模型检查到执行流程**
   - 在 ScenarioRunner.executeAction() 中调用设备模型的 canXxx() 方法
   - 或将检查逻辑移到 reducer 中

2. **初始化钥匙状态**
   - 在 topology 或单独 keys.json 中定义钥匙配置
   - StateStore.initFromTopology() 中加载钥匙

3. **统一 reducer 错误处理**
   - 全部使用 throw 或全部返回 Result 对象

4. **扩展 R4 LOTO 规则**
   - 覆盖所有 ACB_DRAWOUT_WITH_LOTO 类型设备

### 🟡 中优先级（提升质量）

5. **消除 RuleEngine 中的别名处理重复**

6. **使用 immer 替代 JSON 深拷贝**

7. **实现真正的定时事件调度**

8. **动态发现场景文件**

9. **区分"尝试违规"和"实际违规"的计分**

### 🟢 低优先级（长期改进）

10. **添加快照自动清理机制**

11. **抽象反送方向判断逻辑**

12. **扩展回路级开关建模**

---

## 五、代码质量总结

| 维度 | 当前状态 | 建议 |
|:-----|:---------|:-----|
| **架构设计** | ✅ 良好 | 数据驱动原则执行到位 |
| **模块划分** | ✅ 良好 | 边界清晰，职责单一 |
| **类型安全** | ✅ 良好 | TypeScript 类型完整 |
| **错误处理** | ⚠️ 需改进 | 不一致，部分静默失败 |
| **代码复用** | ⚠️ 需改进 | 设备模型未被使用 |
| **性能** | ⚠️ 需改进 | JSON 深拷贝开销大 |
| **可扩展性** | ⚠️ 需改进 | 部分硬编码 |

---

**报告生成完毕**
