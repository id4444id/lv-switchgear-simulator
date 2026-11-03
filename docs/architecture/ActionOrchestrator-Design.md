# ActionOrchestrator - 动作驱动动画架构设计

> 统一管理设备操作的动画与状态提交时序，提升交互真实感

---

## 背景与问题

当前代码库存在以下问题：

| 问题 | 具体表现 | 涉及文件 |
|------|---------|---------|
| **动画散落** | 每个组件自己实现 `setTimeout` + `useFrame` + `ref` 逻辑 | `BreakerControls3D.tsx`, `MasterpactPanel.tsx` |
| **状态瞬跳** | 外部柜子按钮直接 dispatch，无机械反馈 | `MasterpactPanel.tsx` 的 `handleClose/handleOpen` |
| **失败无反馈** | 规则阻断只显示 toast，无视觉动画 | 全局 |
| **连续点击** | 无忙碌锁机制，可能导致动画重叠 | `BreakerControls3D.tsx` |

---

## 设计目标

1. **统一入口**：所有设备操作通过 `runAction(deviceId, actionType, payload)` 触发
2. **4 阶段模型**：PreCheck → AnimateStart → Commit → AnimateEnd/Fail
3. **忙碌锁**：单设备同一时间只能执行一个动作
4. **可扩展**：通过 ActionRegistry 注册新设备的动画映射
5. **复用现有模式**：保留 `useRackingAnimation` 的状态机设计

---

## 核心架构

### 4 阶段动作模型

```mermaid
flowchart LR
    subgraph PreCheck[1. PreCheck]
        A[useActionValidator] --> B{Allowed?}
    end
    
    subgraph AnimateStart[2. AnimateStart]
        B -->|Yes| C[播放机械反馈动画]
        C --> D[设置 busyLock]
    end
    
    subgraph Commit[3. Commit]
        D --> E[等待动画到达触点变化时刻]
        E --> F[dispatch action to sim-core]
    end
    
    subgraph AnimateEnd[4. AnimateEnd/Fail]
        F --> G{Success?}
        G -->|Yes| H[补完动画: 灯光/指示牌/回弹]
        G -->|No| I[失败动画: 闪红/抖动/回弹]
        B -->|No| I
        H --> J[释放 busyLock]
        I --> J
    end
```

---

## Proposed Changes

### Core Layer

---

#### [NEW] [useActionOrchestrator.ts](file:///d:/md/配电/frontend/src/hooks/useActionOrchestrator.ts)

**统一动作编排 Hook**

```typescript
export interface ActionSequence {
  // 动画开始阶段
  animateStart: (refs: ActionRefs) => Promise<void>;
  // 提交时机（动画进行到多少 ms 时触发 dispatch）
  commitDelayMs: number;
  // 动画结束阶段
  animateEnd: (refs: ActionRefs, success: boolean) => Promise<void>;
}

export interface UseActionOrchestratorOptions {
  deviceId: string;
  onAction: (action: Action) => void;
  getValidation: (actionType: ActionType) => ActionValidation;
}

export interface UseActionOrchestratorReturn {
  // 核心方法
  runAction: (actionType: ActionType, payload?: Record<string, unknown>) => Promise<ActionResult>;
  // 状态
  isBusy: boolean;
  currentAction: ActionType | null;
  lastResult: ActionResult | null;
  // 动画 refs（供 3D 组件绑定）
  refs: ActionRefs;
}

export function useActionOrchestrator(options: UseActionOrchestratorOptions): UseActionOrchestratorReturn;
```

**关键实现逻辑：**

```typescript
const runAction = async (actionType: ActionType, payload?: Record<string, unknown>) => {
  // 1. PreCheck - 使用 useActionValidator 的结果
  const validation = getValidation(actionType);
  if (!validation.allowed) {
    // 播放失败动画
    await playFailureAnimation(refs, validation.message);
    return { success: false, blocked: true, message: validation.message };
  }

  // 2. 检查忙碌锁
  if (isBusy) {
    return { success: false, message: '设备正在操作中' };
  }
  setBusy(true);
  setCurrentAction(actionType);

  try {
    // 3. 获取动画序列
    const sequence = ActionRegistry.get(actionType);
    
    // 4. AnimateStart - 立即给用户机械反馈
    await sequence.animateStart(refs);
    
    // 5. Commit - 在真实触点变化时刻 dispatch
    await delay(sequence.commitDelayMs);
    onAction({ type: actionType, deviceId, payload });
    
    // 6. AnimateEnd - 补完动画
    await sequence.animateEnd(refs, true);
    
    return { success: true };
  } catch (error) {
    // 失败处理
    await playFailureAnimation(refs);
    return { success: false, message: error.message };
  } finally {
    setBusy(false);
    setCurrentAction(null);
  }
};
```

---

#### [NEW] [ActionRegistry.ts](file:///d:/md/配电/frontend/src/animation/ActionRegistry.ts)

**动画映射注册表**

```typescript
import type { ActionType, ActionSequence } from '../types';

// 断路器 OPEN 动画序列
const BREAKER_OPEN: ActionSequence = {
  animateStart: async (refs) => {
    // 红色按钮下压动画 (100-150ms)
    await animateScale(refs.offButton, { to: 0.85, duration: 100 });
  },
  commitDelayMs: 150,  // 在按钮下压后触发 dispatch
  animateEnd: async (refs, success) => {
    // 按钮回弹
    await animateScale(refs.offButton, { to: 1, duration: 100, easing: 'spring' });
    if (success) {
      // 指示灯渐变 (绿→红)
      await animateEmissive(refs.statusIndicator, { to: '#ef4444', duration: 200 });
    }
  },
};

// 断路器 CLOSE 动画序列
const BREAKER_CLOSE: ActionSequence = {
  animateStart: async (refs) => {
    // 绿色按钮下压动画
    await animateScale(refs.onButton, { to: 0.85, duration: 100 });
  },
  commitDelayMs: 150,
  animateEnd: async (refs, success) => {
    await animateScale(refs.onButton, { to: 1, duration: 100, easing: 'spring' });
    if (success) {
      // 指示灯渐变 (红→绿)
      await animateEmissive(refs.statusIndicator, { to: '#22c55e', duration: 200 });
    }
  },
};

// LOTO 挂牌动画序列
const LOTO_TAG_ON: ActionSequence = {
  animateStart: async (refs) => {
    // 锁扣出现动画
    await animateOpacity(refs.lotoTag, { to: 1, duration: 150 });
    await animatePosition(refs.lotoTag, { 
      from: [0, 0.5, 0], 
      to: [0, 0.35, 0.2], 
      duration: 300, 
      easing: 'easeOutBack' 
    });
  },
  commitDelayMs: 300,
  animateEnd: async (refs, success) => {
    if (success) {
      // 轻微摆动
      await animateRotation(refs.lotoTag, { 
        keyframes: [0, 0.05, -0.03, 0.02, 0],
        duration: 400 
      });
    } else {
      // 闪红 + 回弹
      await playFailureFlash(refs.lotoTag);
      await animateOpacity(refs.lotoTag, { to: 0, duration: 150 });
    }
  },
};

// 外部柜体摇柄动画（阻尼平滑）
const RACK_IN_EXTERNAL: ActionSequence = {
  animateStart: async (refs) => {
    // 滑轨阻尼动画
    const targetX = refs.currentPosition === 'DISCONNECTED' ? 0.3 : 0;
    await animatePosition(refs.cabinet, {
      to: [targetX, 0, 0],
      duration: 800,
      easing: 'easeInOutCubic',
    });
  },
  commitDelayMs: 600,  // 在滑轨到达 75% 时 commit
  animateEnd: async (refs, success) => {
    if (success) {
      // 卡扣到位音效位置
      await playSound('rack_click');
    }
  },
};

// 注册表
export const ActionRegistry = new Map<ActionType, ActionSequence>([
  ['OPEN', BREAKER_OPEN],
  ['CLOSE', BREAKER_CLOSE],
  ['LOTO_TAG_ON', LOTO_TAG_ON],
  ['LOTO_TAG_OFF', LOTO_TAG_OFF],
  ['RACK_IN', RACK_IN_EXTERNAL],
  ['RACK_OUT', RACK_OUT_EXTERNAL],
  ['CHARGE', BREAKER_CHARGE],
  ['SWITCH_ON', SWITCH_ROTATE_ON],
  ['SWITCH_OFF', SWITCH_ROTATE_OFF],
  ['ATS_SET_SOURCE', ATS_SOURCE_SWITCH],
  ['ATS_CLOSE_OUTPUT', ATS_OUTPUT_CLOSE],
  ['ATS_OPEN_OUTPUT', ATS_OUTPUT_OPEN],
]);
```

---

#### [NEW] [animationPrimitives.ts](file:///d:/md/配电/frontend/src/animation/animationPrimitives.ts)

**动画原语函数**

```typescript
import * as THREE from 'three';

export interface AnimateOptions {
  duration: number;
  easing?: 'linear' | 'easeInOut' | 'easeOutBack' | 'easeInOutCubic' | 'spring';
}

// 缩放动画
export function animateScale(
  mesh: THREE.Mesh | null,
  options: { to: number } & AnimateOptions
): Promise<void>;

// 位置动画（阻尼平滑）
export function animatePosition(
  object: THREE.Object3D | null,
  options: { from?: [number, number, number]; to: [number, number, number] } & AnimateOptions
): Promise<void>;

// 发光强度动画
export function animateEmissive(
  material: THREE.MeshStandardMaterial | null,
  options: { to: string } & AnimateOptions
): Promise<void>;

// 透明度动画
export function animateOpacity(
  mesh: THREE.Mesh | null,
  options: { to: number } & AnimateOptions
): Promise<void>;

// 旋转动画（0→90° 阻尼）
export function animateRotation(
  object: THREE.Object3D | null,
  options: { to?: number; keyframes?: number[] } & AnimateOptions
): Promise<void>;

// 失败闪烁动画
export function playFailureFlash(
  mesh: THREE.Mesh | null,
  options?: { color?: string; times?: number }
): Promise<void>;

// 失败抖动动画
export function playFailureShake(
  object: THREE.Object3D | null,
  options?: { intensity?: number; duration?: number }
): Promise<void>;
```

---

### Integration Layer

---

#### [MODIFY] [BreakerControls3D.tsx](file:///d:/md/配电/frontend/src/components/topology/BreakerControls3D.tsx)

**重构：使用 ActionOrchestrator 替代内联动画**

```diff
-// 按钮按下动画 - 使用 refs 直接操作 mesh，避免 setState
-useFrame((_, delta) => {
-    // OFF 按钮回弹
-    if (!offButtonState.current.pressed && offButtonState.current.scale < 1) {
-        ...
-    }
-    // ON 按钮回弹
-    ...
-});
-
-// 分闸操作
-const handleOpen = useCallback(() => {
-    if (!isClosed) return;
-    offButtonState.current = { pressed: true, scale: 0.85 };
-    if (offButtonRef.current) {
-        offButtonRef.current.scale.set(0.85, 0.85, 1);
-    }
-    setTimeout(() => {
-        offButtonState.current.pressed = false;
-        onAction({ type: 'OPEN', deviceId });
-    }, 150);
-}, [isClosed, deviceId, onAction]);

+import { useActionOrchestrator } from '../../hooks/useActionOrchestrator';
+import { useBreakerValidator } from '../../hooks/useActionValidator';
+
+// 使用 orchestrator
+const validation = useBreakerValidator(deviceId, state);
+const orchestrator = useActionOrchestrator({
+    deviceId,
+    onAction,
+    getValidation: (type) => {
+        switch (type) {
+            case 'OPEN': return validation.canOpen;
+            case 'CLOSE': return validation.canClose;
+            default: return { allowed: true };
+        }
+    },
+});
+
+// 分闸操作 - 简化为单行调用
+const handleOpen = () => orchestrator.runAction('OPEN');
+const handleClose = () => orchestrator.runAction('CLOSE');
```

---

#### [MODIFY] [MasterpactPanel.tsx](file:///d:/md/配电/frontend/src/components/devices/MasterpactPanel.tsx)

**重构：添加动画支持**

```diff
-// 合闸操作 - 使用规则预检查
-const handleClose = () => {
-    if (!validation.canClose.allowed) return;
-    onAction({ type: 'CLOSE', deviceId });
-};

+// 合闸操作 - 使用 ActionOrchestrator
+const handleClose = async () => {
+    setButtonPressed('on');
+    const result = await orchestrator.runAction('CLOSE');
+    setButtonPressed(null);
+    if (!result.success && result.blocked) {
+        // 触发按钮抖动动画
+        triggerShakeAnimation('on-button');
+    }
+};
```

---

#### [MODIFY] [QuadrantRenderer.tsx](file:///d:/md/配电/frontend/src/components/topology/QuadrantRenderer.tsx)

**添加外部柜体的 rackOffset 阻尼动画**

```diff
-// 当前：rackOffset 直接从状态读取，瞬跳
-const rackOffset = breaker.pos === 'CONNECTED' ? 0 : breaker.pos === 'TEST' ? 0.15 : 0.3;

+// 改进：使用 damping 平滑过渡
+const targetRackOffset = breaker.pos === 'CONNECTED' ? 0 : breaker.pos === 'TEST' ? 0.15 : 0.3;
+const [currentRackOffset, setCurrentRackOffset] = useState(targetRackOffset);
+
+useFrame((_, delta) => {
+    // 阻尼平滑
+    const diff = targetRackOffset - currentRackOffset;
+    if (Math.abs(diff) > 0.001) {
+        setCurrentRackOffset(prev => prev + diff * delta * 5);
+    }
+});
```

---

## Verification Plan

### Automated Tests

```bash
# 运行现有测试确保无回归
cd frontend && npm test

# 添加 ActionOrchestrator 单元测试
npm test -- --testPathPattern=useActionOrchestrator
```

### Manual Verification

1. **OPEN/CLOSE 动画流程**
   - 点击红色按钮 → 观察按钮下压 → 等待 150ms → 状态变化 → 指示灯渐变

2. **失败动画**
   - 在 LOTO 状态下尝试合闸 → 观察按钮闪红 + 抖动

3. **忙碌锁**
   - 快速连续点击同一按钮 → 确认只执行一次

4. **外部柜体滑轨**
   - 执行 RACK_OUT → 观察柜体平滑滑出（非瞬跳）

---

## User Review Required

> [!IMPORTANT]
> 以下设计决策需要确认：

1. **动画时长参数**
   - 当前设计：按钮下压 100ms，commit 延迟 150ms，指示灯渐变 200ms
   - 这些值是否符合真实 Masterpact MT32 的手感？

2. **失败动画风格**
   - 当前设计：红色闪烁 + 抖动
   - 是否需要添加音效？

3. **与 `useRackingAnimation` 的关系**
   - **选项 A**：保留 `useRackingAnimation` 独立使用（摇柄操作流程复杂，不适合纳入 ActionRegistry）
   - **选项 B**：将其作为 `ActionRegistry` 的特殊 case
   - 推荐选项 A

4. **Phase 划分**
   - **Phase 1**：核心 Hook + 断路器 OPEN/CLOSE（验证架构）
   - **Phase 2**：扩展到 MasterpactPanel + 失败动画
   - **Phase 3**：LOTO/SWITCH/ATS 全覆盖
   - 是否同意此优先级？
