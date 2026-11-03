# 配电室倒闸仿真 - 模型总览

> 此文档描述"倒闸/切电"在代码里如何实现，以及 S1/S2/S3 三个场景的详细操作流程。

## 1. 总体架构

每次操作都走：**设备物理约束 → 闭锁规则 → reducer 改状态 → 拓扑求解刷新带电**。

```
Action → DeviceModelManager.validateAction() 
       → RuleEngine.evaluate()
       → reduce(state, action)
       → PowerFlowSolver.solve()
```

### 1.1 带电判定 (PowerFlowSolver)

- **算法**: BFS 从所有"有效 SOURCE 节点"出发
- **可达条件**: 存在一条由"可通边"组成的路径即带电
- **SOURCE 有效性**:
  - `SRC_T1`/`SRC_T2` → `utilityA_ok`
  - `SRC_T3`/`SRC_T4` → `utilityB_ok`
  - `GEN_BUS` → `gen.running && gen.ready`

### 1.2 边可通条件

| 控制类型 | 可通条件 |
|---------|---------|
| breaker | `contact=CLOSED && pos=CONNECTED` |
| switch_fixed_rotary | `contact=CLOSED` |
| ats | 对应触点/输出隔离=CLOSED |

---

## 2. 设备-回路映射

| 设备 | 边 | 路径 |
|------|-----|------|
| 1AA0 | E_T1_IN | SRC_T1 ↔ BUS1 |
| 2AA0 | E_T2_IN | SRC_T2 ↔ BUS2 |
| 3AA0 | E_T3_IN | SRC_T3 ↔ BUS3 |
| 4AA0 | E_T4_IN | SRC_T4 ↔ BUS4 |
| 1AA5 | E_T12_1 | BUS1 ↔ LINK_12 |
| 2AA5 | E_T12_2 | BUS2 ↔ LINK_12 |
| 3AA6 | E_T34_3 | BUS3 ↔ LINK_34 |
| 4AA6 | E_T34_4 | BUS4 ↔ LINK_34 |
| 4AA4 | E_4AA4 | BUS4 ↔ ATS_N_IN |
| 3AA8 | E_3AA8 | GEN_BUS ↔ ATS_E_IN |
| 3AA7 | E_ATS_N/E/OUT | ATS 三触点 |

---

## 3. S1: T1检修退出 → T2转供BUS1

### 初始态
- BUS1 ← T1 (1AA0 合闸+CONNECTED)
- BUS2 ← T2 (2AA0 合闸+CONNECTED)
- 联络未通 (1AA5/2AA5 开)

### 操作流程

| 步骤 | 操作 | 拓扑效果 |
|-----|------|---------|
| 1 | 1AA0 OPEN | 准备摇出 |
| 2 | 1AA0 RACK_OUT ×2 | BUS1 失电 |
| 3 | 1AA5 RACK_IN ×2 → CHARGE → CLOSE | 打通 E_T12_1 |
| 4 | 2AA5 SWITCH_CLOSE | 打通 E_T12_2 |
| - | **结果** | BUS1 由 T2 转供 |

### 关键闭锁
- **G1_NO_PARALLEL_T12**: 若 1AA0 仍合闸，合联络会被阻断

---

## 4. S2: T4检修退出 → T3转供BUS4

### 初始态
- BUS3 ← T3, BUS4 ← T4
- 3AA6 挂牌 (tag_LOTO=ON)

### 操作流程

| 步骤 | 操作 | 说明 |
|-----|------|-----|
| 1 | 4AA0 OPEN → RACK_OUT ×2 | BUS4 失电 |
| 2 | LOTO_REMOVE(3AA6) | 解除挂牌 |
| 3 | 3AA6 RACK_IN ×2 → CHARGE → CLOSE | 打通母联3#侧 |
| 4 | 4AA6 RACK_IN ×2 → CHARGE → CLOSE | 打通母联4#侧 |
| - | **结果** | BUS4 由 T3 转供 |

### 关键闭锁
- **R4**: 挂牌状态禁止操作 3AA6
- **G2_NO_PARALLEL_T34**: 若 4AA0 仍合闸，合母联会被阻断

---

## 5. S3: 双路市电全失 → 油机ATS反送BUS3

### 事件序列
1. `T+0`: 市电全失 (`utilityA_ok=false, utilityB_ok=false`)
2. `T+10s`: 油机就绪 (`gen.running=true, gen.ready=true`)
3. 教员触发: 市电恢复

### 操作流程

| 阶段 | 操作 | 说明 |
|-----|------|-----|
| **隔离** | 3AA0 OPEN → RACK_OUT ×2 | R1 前置条件 |
| **建链** | 3AA8 RACK_IN ×2 → CHARGE → CLOSE | 打通 GEN_BUS → ATS_E_IN |
| **反送** | ATS_SET_SOURCE(EMERGENCY) + ATS_CLOSE_OUTPUT | BUS3 由油机带电 |
| **回切** | 4AA4 投入 + ATS_SET_SOURCE(NORMAL) | 从常用源反送 |
| **恢复** | ATS_OPEN_OUTPUT + 3AA0 恢复 | BUS3 回到 T3 正常供电 |

### 关键闭锁
- **R1**: ATS 输出合闸需 3AA0 已隔离
- **R3**: ATS 反送期间禁止合母联
- **R5**: ATS 切换需源端断路器已合闸

---

## 6. 实现风险点

> [!WARNING]
> 以下情况可能需要补充规则或逻辑

1. **G1/G2 漏洞**: 只拦截"合联络"动作；若联络已合着，再合进线不会阻止并列
2. **ATS 不自动切换**: 油机就绪后需手动触发 `ATS_SET_SOURCE`
3. ~~**规则 ID 引用错误**~~: ✅ 已修复 (R3 ID 拼写)
