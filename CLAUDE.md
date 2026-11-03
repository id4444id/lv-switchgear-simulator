# 配电室倒闸操作演示/仿真系统（供 Claude Code 执行的实现说明）

> **版本**: V2.0  
> **更新日期**: 2026-01-12  
> **目标**: 让 Claude Code **按数据驱动**方式实现离线可运行的"倒闸操作演示 + 操作模拟演练"系统核心逻辑（后续可接 UI/动画），并确保闭锁与操作规程严格生效。

---

## 0. 项目范围（务必遵守）

### 0.1 只做低压侧四台变压器的倒闸

| 功能模块               | 包含                                                                 | 排除                       |
| :--------------------- | :------------------------------------------------------------------- | :------------------------- |
| **变压器检修/退出与恢复** | T1-T4 进线断路器的分合闸、摇进摇出、挂牌操作                           | 高压侧 10KV 操作           |
| **负荷转供**           | 母联/联络、备自投逻辑                                                 | 全站 SCADA 集成            |
| **油机应急供电**       | 两路市电全失 → 油机启动 → ATS 切换 → BUS3 反送 → 市电恢复回切           | 真实 PLC 通信              |
| **负荷管理**           | 负荷分级（L0/L1/L2）、冗余对监控、减载建议                              | 实时计量（电流/功率计算）   |

### 0.2 已确认的关键一次逻辑（南侧复杂点）

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              南侧供电逻辑图                                   │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│   [T3源] ──3AA0──► [BUS3] ◄───────────────────────────────────┐             │
│                       │                                       │             │
│                       │                              [ATS_OUT](3AA7)        │
│                       │                                  ▲                  │
│                    [3AA6]                               │                  │
│                       │                    ┌────────────┴────────────┐     │
│                       ▼                    │                         │     │
│                  [LINK_34]            [NORMAL_IN]              [EMERG_IN]  │
│                       ▲                    ▲                         ▲     │
│                       │                    │                         │     │
│                    [4AA6]               [4AA4]                    [3AA8]   │
│                       │                    │                         │     │
│   [T4源] ──4AA0──► [BUS4] ─────────────────┘          [柴油发电机 GEN_BUS]  │
│                                                                             │
└─────────────────────────────────────────────────────────────────────────────┘

关键路径说明：
• BUS4 → 4AA4 → ATS(3AA7) Normal 输入：4AA4 是 BUS4 给 ATS 常用源的馈出断路器（不是母联）
• GEN → 3AA8 → ATS(3AA7) Emergency 输入：发电机应急源通过 3AA8 进入 ATS
• ATS_OUT 直接并入 BUS3：当 3AA0 断开并摇出时，ATS 输出可反送 BUS3
• R3 硬闭锁：当 ATS 正在以 BUS4 作为 Normal 源反送 BUS3 时，禁止合母联（3AA6/4AA6）
```

---

## 1. 工程数据包（JSON 配置）

### 1.1 文件清单与用途

| 文件名                                | 类型             | 核心用途                                               |
| :------------------------------------ | :--------------- | :----------------------------------------------------- |
| `manifest.json`                       | 索引             | 版本号 + 文件清单 + 重要备注                            |
| `topology.v2.json`                    | 拓扑             | 节点（BUS/SOURCE）、设备（断路器/ATS）、边（电气连接）    |
| `rules.v2.json`                       | 规则             | 7 条闭锁规则（JSON-Logic 语法）                         |
| `loads.v3.json`                       | 负荷             | 抽屉柜回路清单（名称/等级/标签），允许 `uncertain=true`  |
| `redundancy_map.json`                 | 冗余             | 关键系统的主/备电源回路配对                              |
| `load_shedding_profiles.json`         | 减载             | 油机容量受限时的负荷切除建议策略                         |
| `scenario_S1_T1_to_T2.json`           | 场景             | T1 检修 → T2 转供 BUS1 → 恢复                           |
| `scenario_S2_T4_to_T3.json`           | 场景             | T4 检修 → T3 转供 BUS4 → 恢复                           |
| `scenario_S3_ATS_backfeed_BUS3.json`  | 场景             | 全停 → 油机 → ATS 反送 BUS3 → 市电恢复回切               |

### 1.2 数据驱动原则

> **铁律**: 拓扑/规则/场景/负荷的任何改变，**不应要求修改核心代码**。  
> 所有业务逻辑必须从 JSON 配置中解析，代码只提供通用求解器和设备模型。

---

## 2. 推荐的代码结构

> Claude Code 可自行选择语言（TypeScript/Node、C#、Python 均可），但必须实现以下模块边界。

```
/sim-core
├── /config                         # 配置加载器
│   ├── loadTopology()              # 解析 topology.v2.json
│   ├── loadRules()                 # 解析 rules.v2.json
│   ├── loadLoads()                 # 解析 loads.v3.json
│   ├── loadRedundancy()            # 解析 redundancy_map.json
│   ├── loadSheddingProfiles()      # 解析 load_shedding_profiles.json
│   └── loadScenario(scenarioId)    # 解析指定场景文件
│
├── /state                          # 状态管理
│   ├── StateStore                  # 不可变状态容器 + 快照/回滚
│   ├── reducers                    # Action → State 的纯函数转换
│   └── selectors                   # 状态查询（如 isEnergized(busId)）
│
├── /engine                         # 仿真引擎
│   ├── PowerFlowSolver             # 拓扑求解：计算各节点带电状态
│   ├── RuleEngine                  # 规则引擎：前置拦截 + JSON-Logic 求值
│   ├── ScenarioRunner              # 场景运行器：事件/计时/脚本
│   └── LoadManager                 # 负荷管理：冗余对/减载/L0-L2 分级
│
├── /models                         # 设备模型
│   ├── ACB_DRAWOUT                 # 抽出式断路器
│   ├── ACB_DRAWOUT_WITH_LOTO       # 带挂牌的抽出式断路器
│   ├── SWITCH_FIXED_ROTARY         # 固定式旋转手柄开关
│   ├── ATS_ASCO_BYPASS             # ASCO 自动转换开关
│   └── KeyInterlock                # 钥匙联锁逻辑
│
├── /actions                        # 操作动作定义
│   ├── BreakerActions              # OPEN/CLOSE/RACK_IN/RACK_OUT
│   ├── LOTOActions                 # LOTO_ATTACH/LOTO_REMOVE
│   ├── ATSActions                  # ATS_SET_SOURCE/ATS_CLOSE_OUTPUT
│   └── KeyActions                  # KEY_REMOVE/KEY_INSERT
│
├── /output                         # 输出接口（供 UI 消费）
│   ├── OperationLog                # 操作日志
│   ├── EnergizedDiff               # 带电状态变化
│   ├── RuleViolations              # 规则违规记录
│   └── ActivePath                  # 供电路径（用于光流动画）
│
└── /tests                          # 测试套件
    ├── scenario.test               # S1/S2/S3 场景回归
    ├── interlock.test              # R1-R5/G1-G2 规则验证
    └── keyInterlock.test           # 钥匙联锁专项测试
```

### 2.1 可移植性要求

- `sim-core` **不依赖任何 UI 框架**（Unity / Web / Qt 都能接入）
- 未来多人在线：只替换"输入输出适配层"和"状态同步层"，`sim-core` 核心不改
- 可编译为 WebAssembly 或 DLL 供嵌入式使用

---

## 3. 状态模型（必须按配置支持）

### 3.1 母线/节点状态

```typescript
interface NodeState {
  id: string;                          // 如 "BUS1", "BUS3"
  energized: boolean;                  // 是否带电
  source: SourceType;                  // 供电来源
  conflict: boolean;                   // 多源冲突标记
  voltage?: number;                    // 可选：电压值（用于动画）
  activePath?: string[];               // 可选：供电路径（边 ID 列表）
}

enum SourceType {
  T1 = "T1",
  T2 = "T2",
  T3 = "T3",
  T4 = "T4",
  GEN = "GEN",
  ATS_NORMAL = "ATS_NORMAL",
  ATS_EMERG = "ATS_EMERG",
  NONE = "NONE"
}
```

### 3.2 断路器状态（ACB_DRAWOUT）

```typescript
interface BreakerState {
  id: string;                          // 如 "1AA0", "3AA6"
  contact: "OPEN" | "CLOSED";
  pos: "DISCONNECTED" | "TEST" | "CONNECTED";  // 抽屉位置
  tag_LOTO?: "ON" | "OFF";             // 仅 ACB_DRAWOUT_WITH_LOTO 类型有此属性
  keySlot?: string | null;             // 钥匙插槽状态（钥匙ID 或 null）
  charged?: boolean;                   // 是否已储能
}
```

### 3.3 固定旋转开关状态（SWITCH_FIXED_ROTARY）

```typescript
interface FixedRotaryState {
  id: string;                          // 如 "2AA5"
  contact: "OPEN" | "CLOSED";
  // 无 pos 属性（固定式，不可摇出）
}
```

### 3.4 ATS 状态（ATS_ASCO_BYPASS）

```typescript
interface ATSState {
  id: string;                          // 如 "3AA7"
  mode: "AUTO" | "MANUAL";
  selectedSource: "NONE" | "NORMAL" | "EMERGENCY";
  bypassHandle: "AUTO" | "BYPASS" | "ISOLATE";  // 蓝色旁路手柄
  contacts: {
    NORMAL_CONTACT: "OPEN" | "CLOSED";
    EMERG_CONTACT: "OPEN" | "CLOSED";
    OUTPUT_ISOLATOR: "OPEN" | "CLOSED";
  };
}
```

> **ATS 内部约束**：必须支持 **Break-Before-Make** (BBM)，即 `NORMAL_CONTACT` 与 `EMERG_CONTACT` 不允许同时为 `CLOSED`（由 R2 规则强制）。

### 3.5 钥匙状态（KeyInterlock）

```typescript
interface KeyState {
  keyId: string;                       // 如 "KEY_T1_LINK"
  location: string | "OPERATOR";       // 当前位置：设备 ID 或 "OPERATOR"（操作员持有）
  linkedDevices: string[];             // 可插入的设备列表（如 ["1AA0", "1AA5"]）
}
```

> **钥匙联锁逻辑**：某些断路器组共用一把钥匙，拔出 A 锁钥匙后才能插入 B 锁，确保操作顺序唯一性。

### 3.6 负荷/回路状态

```typescript
interface CircuitState {
  panelId: string;                     // 如 "1AA12"
  circuitId: string;                   // 如 "1L1"
  name: string;
  tier: "L0" | "L1" | "L2";            // 负荷等级
  energized: boolean;                  // 根据所属母线计算
  tags: string[];                      // 如 ["FIRE_CONTROL", "CRITICAL"]
}
```

---

## 4. 拓扑求解器（PowerFlowSolver）

### 4.1 输入

- `topology`：nodes / devices / edges（来自 `topology.v2.json`）
- `currentState`：各设备的当前触点/位置/ATS 触点状态

### 4.2 输出

```typescript
interface PowerFlowResult {
  nodes: Map<string, NodeState>;       // 所有节点的带电状态
  paths: Map<string, string[]>;        // 每个节点的供电路径
  conflicts: ConflictInfo[];           // 多源冲突列表
}

interface ConflictInfo {
  nodeId: string;
  sources: SourceType[];               // 冲突的多个电源
}
```

### 4.3 算法要求

```python
def solve_power_flow(topology, state):
    """
    1. 初始化所有节点为 energized=False, source=NONE
    2. 识别所有 SOURCE 节点，根据对应进线断路器状态判断是否激活
    3. 从激活的 SOURCE 节点出发，BFS/DFS 遍历
    4. 对于每条 edge:
       - 检查 control.kind 和对应设备状态
       - breaker: contact=CLOSED AND pos=CONNECTED → 可通
       - switch_fixed_rotary: contact=CLOSED → 可通
       - ats: 根据 selectedSource 和 contacts 判断
    5. 标记可达节点为 energized=True，记录 source 和 path
    6. 冲突检测：若同一节点被多个 SOURCE 可达，标记 conflict=True
    """
```

### 4.4 边的控制条件

| control.kind         | 可通条件                                                                 |
| :------------------- | :----------------------------------------------------------------------- |
| `breaker`            | `contact == CLOSED` AND `pos == CONNECTED`                               |
| `switch_fixed_rotary`| `contact == CLOSED`                                                      |
| `ats` (NORMAL_CONTACT) | `selectedSource == NORMAL` AND `contacts.NORMAL_CONTACT == CLOSED`     |
| `ats` (EMERG_CONTACT)  | `selectedSource == EMERGENCY` AND `contacts.EMERG_CONTACT == CLOSED`   |
| `ats` (OUTPUT_ISOLATOR)| `contacts.OUTPUT_ISOLATOR == CLOSED`                                   |

---

## 5. 操作动作（Actions）与规则拦截（RuleEngine）

### 5.1 动作类型完整列表

#### 5.1.1 断路器动作

| Action                | 参数          | 前置条件                           | 状态变化                           |
| :-------------------- | :------------ | :--------------------------------- | :--------------------------------- |
| `BREAKER_OPEN`        | `breakerId`   | -                                  | `contact: CLOSED → OPEN`           |
| `BREAKER_CLOSE`       | `breakerId`   | `charged == true`, 无规则拦截       | `contact: OPEN → CLOSED`           |
| `BREAKER_RACK_OUT`    | `breakerId`   | `contact == OPEN`                  | `pos: CONNECTED → TEST → DISCONNECTED` |
| `BREAKER_RACK_IN`     | `breakerId`   | `tag_LOTO != ON`, 无规则拦截        | `pos: DISCONNECTED → TEST → CONNECTED` |
| `BREAKER_CHARGE`      | `breakerId`   | `pos == CONNECTED`                 | `charged: false → true`            |

#### 5.1.2 LOTO 挂牌动作

| Action                | 参数          | 前置条件                           | 状态变化                           |
| :-------------------- | :------------ | :--------------------------------- | :--------------------------------- |
| `LOTO_ATTACH`         | `breakerId`   | `contact == OPEN`, `pos == DISCONNECTED` | `tag_LOTO: OFF → ON`         |
| `LOTO_REMOVE`         | `breakerId`   | -                                  | `tag_LOTO: ON → OFF`               |

#### 5.1.3 ATS 动作

| Action                | 参数                        | 前置条件                           | 状态变化                           |
| :-------------------- | :-------------------------- | :--------------------------------- | :--------------------------------- |
| `ATS_SET_SOURCE`      | `atsId`, `requestedSource`  | 目标源有压，R5 规则通过             | `selectedSource` 切换              |
| `ATS_CLOSE_OUTPUT`    | `atsId`                     | R1 规则通过                        | `OUTPUT_ISOLATOR: OPEN → CLOSED`   |
| `ATS_OPEN_OUTPUT`     | `atsId`                     | -                                  | `OUTPUT_ISOLATOR: CLOSED → OPEN`   |
| `ATS_SET_MODE`        | `atsId`, `mode`             | -                                  | `mode` 切换                        |

#### 5.1.4 钥匙动作

| Action                | 参数                        | 前置条件                           | 状态变化                           |
| :-------------------- | :-------------------------- | :--------------------------------- | :--------------------------------- |
| `KEY_REMOVE`          | `keyId`, `deviceId`         | 设备 `contact == OPEN`              | `key.location: deviceId → OPERATOR` |
| `KEY_INSERT`          | `keyId`, `deviceId`         | `key.location == OPERATOR`, 设备在 `linkedDevices` | `key.location: OPERATOR → deviceId` |

### 5.2 规则引擎执行流程

```
┌─────────────────────────────────────────────────────────────────────┐
│                         Action 处理流程                              │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│   [用户/脚本发出 Action]                                             │
│            │                                                        │
│            ▼                                                        │
│   ┌─────────────────┐                                               │
│   │  RuleEngine     │  ◄── rules.v2.json (JSON-Logic)               │
│   │  前置拦截        │                                               │
│   └────────┬────────┘                                               │
│            │                                                        │
│      ┌─────┴─────┐                                                  │
│      │           │                                                  │
│   BLOCK       ALLOW                                                 │
│      │           │                                                  │
│      ▼           ▼                                                  │
│   返回错误    ┌─────────────────┐                                    │
│   (denyMsg)  │  Reducer        │                                    │
│              │  修改 State      │                                    │
│              └────────┬────────┘                                    │
│                       │                                             │
│                       ▼                                             │
│              ┌─────────────────┐                                    │
│              │ PowerFlowSolver │                                    │
│              │ 重算 energized  │                                    │
│              └────────┬────────┘                                    │
│                       │                                             │
│                       ▼                                             │
│              ┌─────────────────┐                                    │
│              │  输出结果        │                                    │
│              │  - operationLog │                                    │
│              │  - energizedDiff│                                    │
│              │  - activePath   │                                    │
│              └─────────────────┘                                    │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

> **铁律**: 禁止直接改 state 绕过规则。所有 Action 必须经过 RuleEngine。

---

## 6. 必须实现的闭锁规则（最低验收）

以下规则已在 `rules.v2.json` 中定义，实现时必须保证它们能被正确评估并生效：

### 6.1 规则总览

| 规则 ID | 严重等级 | 触发设备          | 触发动作                   | 闭锁条件                                           |
| :------ | :------- | :---------------- | :------------------------- | :------------------------------------------------- |
| **R1**  | `BLOCK`  | `3AA7`            | `ATS_CLOSE_OUTPUT`         | `3AA0` 未分闸或未摇出                               |
| **R2**  | `BLOCK`  | `3AA7`            | `ATS_INTERNAL_COMMIT`      | 常用与应急触点同时闭合                              |
| **R3**  | `BLOCK`  | `3AA6`, `4AA6`    | `RACK_IN`, `CLOSE`         | ATS 正在由 BUS4 反送 BUS3（见下方详解）              |
| **R4**  | `BLOCK`  | `3AA6`            | `RACK_IN`, `CLOSE`         | `tag_LOTO == ON`                                   |
| **R5**  | `BLOCK`  | `3AA7`            | `ATS_SET_SOURCE`           | 目标电源侧无压或进线断路器未合                       |
| **G1**  | `BLOCK`  | `1AA5`, `2AA5`    | `CLOSE`                    | `1AA0` 与 `2AA0` 同时 CLOSED + CONNECTED            |
| **G2**  | `BLOCK`  | `3AA6`, `4AA6`    | `CLOSE`                    | `3AA0` 与 `4AA0` 同时 CLOSED + CONNECTED            |

### 6.2 R3 硬闭锁详解（最关键）

**闭锁条件**（ALL 条件同时满足时触发 BLOCK）：

```json
{
  "and": [
    { "==": [{ "var": "state.ats.3AA7.contacts.OUTPUT_ISOLATOR" }, "CLOSED"] },
    { "==": [{ "var": "state.ats.3AA7.selectedSource" }, "NORMAL"] },
    { "==": [{ "var": "state.breakers.4AA4.contact" }, "CLOSED"] },
    { "==": [{ "var": "state.nodes.BUS4.energized" }, true] }
  ]
}
```

**拦截场景**：
- 当 BUS4 有电（T4 供电）
- 且 4AA4 合闸（向 ATS 常用侧送电）
- 且 ATS 选定 NORMAL 源
- 且 ATS OUTPUT_ISOLATOR 闭合（反送 BUS3）

此时，尝试对 `3AA6` 或 `4AA6` 执行 `RACK_IN` 或 `CLOSE` 将被**硬阻断**。

**原因**：防止形成 `BUS4 → ATS → BUS3 → 母联 → BUS4` 闭环环流。

---

## 7. 负荷管理模块（LoadManager）

### 7.1 负荷分级

| 等级   | 标签示例                                | 说明                                       | 油机时策略      |
| :----- | :-------------------------------------- | :----------------------------------------- | :-------------- |
| **L0** | `FIRE_PUMP`, `FIRE_CONTROL`, `CRITICAL` | 消防/消控/UPS 输入等**必须保障**的负荷      | `KEEP`（必须保留）|
| **L1** | `EMERGENCY_LIGHTING`, `KITCHEN_EXHAUST` | 应急照明/必要风机等**尽量保留**负荷         | `KEEP`          |
| **L2** | `HVAC`, `LIGHTING`, `KITCHEN`           | 空调/普通照明/厨房等**非关键**负荷          | `SUGGEST_OPEN` |

### 7.2 冗余对管理

从 `redundancy_map.json` 加载主/备回路配对，实现以下功能：

```typescript
interface RedundancyPair {
  system: string;              // 如 "消防控制中心"
  main: { panelId: string; circuitId: string };
  backup: { panelId: string; circuitId: string };
  notes?: string;
}

class LoadManager {
  // 检查冗余对的供电状态
  checkRedundancy(pair: RedundancyPair): {
    mainEnergized: boolean;
    backupEnergized: boolean;
    status: "BOTH_OK" | "MAIN_ONLY" | "BACKUP_ONLY" | "BOTH_LOST";
  }

  // 获取减载建议（油机容量受限时）
  getSheddingSuggestions(profile: string): CircuitState[];
}
```

### 7.3 减载策略执行

当触发 `GEN_LIMITED_ESSENTIALS` 减载策略时：

1. 遍历所有 `tier == "L2"` 的回路
2. 返回 `SUGGEST_OPEN` 列表（建议切除）
3. UI 层可高亮这些回路，提示操作员手动切除

---

## 8. 场景引擎（ScenarioRunner）

### 8.1 场景文件结构

```typescript
interface Scenario {
  id: string;
  name: string;
  modeOptions: { demo: boolean; practice: boolean; exam: boolean };
  parameters: Record<string, number>;   // 延时参数（如 gen_start_delay_ms）
  initState: Partial<GlobalState>;      // 初始状态覆盖
  events: ScenarioEvent[];              // 事件列表
  scriptHints: ScriptHint[];            // 给 UI 的操作提示
  objectives: Objective[];              // 达成目标
  scoring: ScoringConfig;               // 计分规则
}

interface ScenarioEvent {
  id: string;
  type: "SOURCE_CHANGE" | "GEN_READY" | "EXTERNAL_TRIGGER" | "GEN_STOP";
  at?: string;                          // 如 "T+0"
  afterParam?: string;                  // 如 "gen_start_delay_ms"
  triggerName?: string;                 // 外部触发名（如 "GRID_RESTORED"）
  payload: Partial<GlobalState>;
  note?: string;
}
```

### 8.2 场景运行器职责

```typescript
class ScenarioRunner {
  // 加载并初始化场景
  loadScenario(scenarioId: string): void;
  
  // 开始运行（启动计时器、事件队列）
  start(): void;
  
  // 外部触发事件（如教员点击"恢复市电"）
  trigger(triggerName: string): void;
  
  // 检查目标达成状态
  checkObjectives(): ObjectiveResult[];
  
  // 获取当前得分
  getScore(): number;
}
```

### 8.3 三大场景概述

| 场景 ID | 名称                                   | 核心操作                                                         |
| :------ | :------------------------------------- | :--------------------------------------------------------------- |
| **S1**  | T1 检修 → T2 转供 BUS1                 | 分闸 1AA0 → 摇出 → 投入 1AA5/2AA5 联络 → 验证 BUS1 带电           |
| **S2**  | T4 检修 → T3 转供 BUS4                 | 分闸 4AA0 → 摇出 → **摘牌 3AA6** → 投入 3AA6/4AA6 母联             |
| **S3**  | 全停 → 油机 → ATS 反送 BUS3 → 恢复回切 | 隔离 3AA0 → 油机启动 → ATS 切至 EMERG → 反送 BUS3 → 恢复后回切    |

---

## 9. 输出接口规范（给 UI 消费）

即使先不做 3D/动画，也必须输出这些数据，便于 UI 接入：

### 9.1 操作日志

```typescript
interface OperationLogEntry {
  timestamp: number;                    // 毫秒时间戳
  action: Action;                       // 执行的动作
  result: "ALLOWED" | "BLOCKED";
  denyReason?: string;                  // 若 BLOCKED，返回 denyMessage
  operator: "TRAINEE" | "SCRIPT" | "SYSTEM";
  stateSnapshot?: string;               // 可选：状态快照 ID
}
```

### 9.2 带电状态变化

```typescript
interface EnergizedDiff {
  timestamp: number;
  changes: {
    nodeId: string;
    from: { energized: boolean; source: SourceType };
    to: { energized: boolean; source: SourceType };
  }[];
}
```

### 9.3 规则违规记录

```typescript
interface RuleViolation {
  timestamp: number;
  ruleId: string;                       // 如 "R3_HARD_BLOCK..."
  severity: "BLOCK" | "WARNING";
  message: string;                      // denyMessage
  attemptedAction: Action;
}
```

### 9.4 供电路径（用于光流动画）

```typescript
interface ActivePath {
  nodeId: string;                       // 目标节点
  source: SourceType;                   // 电源类型
  edgeIds: string[];                    // 经过的边 ID 列表
  direction: "FORWARD" | "REVERSE";     // 光流方向（ATS 反送为 REVERSE）
}
```

---

## 10. 设备交互规范（供 UI 参考）

### 10.1 抽出式断路器（ACB_DRAWOUT）完整操作流程

```
┌─────────────────────────────────────────────────────────────────────┐
│              Masterpact MT32 H1 操作流程（以 1AA0 为例）              │
├─────────────────────────────────────────────────────────────────────┤
│                                                                     │
│  初始状态: contact=CLOSED, pos=CONNECTED, charged=true              │
│                                                                     │
│  ┌─────────────────────────────────────────────────────────────┐   │
│  │                      分闸流程                                │   │
│  ├─────────────────────────────────────────────────────────────┤   │
│  │  1. 按下红色 "Push OFF" 按钮                                  │   │
│  │     → contact: CLOSED → OPEN                                 │   │
│  │                                                              │   │
│  │  2. 将钥匙逆时针旋转至水平位置                                 │   │
│  │     → 解锁合闸按钮                                            │   │
│  │                                                              │   │
│  │  3. 拔出钥匙（仅在 OPEN 状态下允许）                            │   │
│  │     → key.location: 1AA0 → OPERATOR                          │   │
│  │                                                              │   │
│  │  4. 按住抽架灰色 OPEN 按钮，插入摇柄                           │   │
│  │                                                              │   │
│  │  5. 逆时针旋转摇柄                                            │   │
│  │     → pos: CONNECTED → TEST → DISCONNECTED                   │   │
│  │                                                              │   │
│  │  6. 悬挂"禁止合闸"警示牌（可选）                               │   │
│  │     → tag_LOTO: OFF → ON                                     │   │
│  └─────────────────────────────────────────────────────────────┘   │
│                                                                     │
│  ┌─────────────────────────────────────────────────────────────┐   │
│  │                      合闸流程                                │   │
│  ├─────────────────────────────────────────────────────────────┤   │
│  │  1. 移除警示牌（如有）                                        │   │
│  │     → tag_LOTO: ON → OFF                                     │   │
│  │                                                              │   │
│  │  2. 将断路器置于抽架导轨，按下灰色释放按钮                      │   │
│  │                                                              │   │
│  │  3. 顺时针旋转摇柄                                            │   │
│  │     → pos: DISCONNECTED → TEST → CONNECTED                   │   │
│  │                                                              │   │
│  │  4. 插入钥匙，顺时针旋转至垂直位置                             │   │
│  │     → key.location: OPERATOR → 1AA0                          │   │
│  │     ⚠️ 此时钥匙无法拔出！                                     │   │
│  │                                                              │   │
│  │  5. 手动下拉储能手柄 6-8 次（若未自动储能）                     │   │
│  │     → charged: false → true                                  │   │
│  │     → 听到"咔哒"声，指示器显示 "Charged OK"                   │   │
│  │                                                              │   │
│  │  6. 确认 "Ready to Close" 后，按下绿色 "Push ON" 按钮          │   │
│  │     → contact: OPEN → CLOSED                                 │   │
│  └─────────────────────────────────────────────────────────────┘   │
│                                                                     │
└─────────────────────────────────────────────────────────────────────┘
```

### 10.2 固定旋转开关（2AA5）

- **无摇出/摇入动画**
- 仅支持 `contact` 切换（旋转黑色手柄）
- UI 应显示与其他断路器不同的外观

### 10.3 ATS（3AA7）状态机

```
                    ┌──────────────┐
                    │     IDLE     │
                    │ source=NONE  │
                    └──────┬───────┘
                           │
      ┌────────────────────┴────────────────────┐
      │ 常用源有压                               │ 应急源有压
      │ 4AA4 合闸                               │ 3AA8 合闸
      ▼                                         ▼
┌─────────────┐                          ┌─────────────┐
│   NORMAL    │◄─────── 回切 ───────────│  EMERGENCY  │
│ selectedSrc │        (5s 延时)         │ selectedSrc │
│  =NORMAL    │                          │  =EMERGENCY │
│ NORMAL_     │                          │ EMERG_      │
│ CONTACT     │                          │ CONTACT     │
│  =CLOSED    │                          │  =CLOSED    │
└─────────────┘                          └─────────────┘
      │                                         │
      │      当 OUTPUT_ISOLATOR=CLOSED          │
      │      BUS3 接收反送电                    │
      └─────────────────────────────────────────┘
```

---

## 11. 测试用例规范（Claude Code 必须交付）

### 11.1 场景回归测试

```typescript
describe("Scenario Tests", () => {
  test("S1: T1 → T2 转供", async () => {
    const runner = new ScenarioRunner("S1_T1_MAINT_TO_T2");
    runner.start();
    
    // 执行标准操作序列
    await runner.executeAction({ type: "BREAKER_OPEN", breakerId: "1AA0" });
    await runner.executeAction({ type: "BREAKER_RACK_OUT", breakerId: "1AA0" });
    await runner.executeAction({ type: "BREAKER_RACK_IN", breakerId: "1AA5" });
    await runner.executeAction({ type: "BREAKER_CLOSE", breakerId: "1AA5" });
    await runner.executeAction({ type: "SWITCH_CLOSE", switchId: "2AA5" });
    
    // 验证目标
    expect(runner.isNodeEnergized("BUS1")).toBe(true);
    expect(runner.getViolations()).toHaveLength(0);
    expect(runner.checkObjectives()).toEqual([{ id: "OBJ1", passed: true }]);
  });
  
  // S2, S3 类似...
});
```

### 11.2 R3 专项测试（必须）

```typescript
describe("R3 Hard Block Test", () => {
  test("R3: 禁止在 ATS 反送时合母联", () => {
    // 构造状态：BUS4 有电、4AA4 合、ATS 选 NORMAL 且 OUTPUT 闭、BUS3 被反送
    const state = createState({
      nodes: { BUS4: { energized: true } },
      breakers: {
        "4AA4": { contact: "CLOSED", pos: "CONNECTED" },
        "3AA6": { contact: "OPEN", pos: "DISCONNECTED" },
      },
      ats: {
        "3AA7": {
          selectedSource: "NORMAL",
          contacts: {
            NORMAL_CONTACT: "CLOSED",
            OUTPUT_ISOLATOR: "CLOSED",
          },
        },
      },
    });
    
    const engine = new RuleEngine(rules);
    
    // 尝试合 3AA6
    const result = engine.evaluate("BREAKER_RACK_IN", "3AA6", state);
    
    expect(result.allowed).toBe(false);
    expect(result.ruleId).toBe("R3_HARD_BLOCK_TIE_DURING_ATS_BACKFEED_FROM_BUS4");
    expect(result.denyMessage).toContain("禁止合 3AA6/4AA6 形成闭环");
  });
});
```

### 11.3 钥匙联锁测试

```typescript
describe("Key Interlock Test", () => {
  test("钥匙拔出前必须分闸", () => {
    const state = createState({
      breakers: { "1AA0": { contact: "CLOSED" } },
      keys: { "KEY_T1": { location: "1AA0" } },
    });
    
    const result = executeAction({ type: "KEY_REMOVE", keyId: "KEY_T1", deviceId: "1AA0" }, state);
    
    expect(result.allowed).toBe(false);
    expect(result.error).toContain("断路器处于合闸状态");
  });
  
  test("钥匙唯一性约束", () => {
    const state = createState({
      breakers: { "1AA5": { contact: "OPEN" } },
      keys: { "KEY_T1": { location: "1AA0" } },  // 钥匙在 1AA0
    });
    
    // 尝试将钥匙插入 1AA5（钥匙不在操作员手中）
    const result = executeAction({ type: "KEY_INSERT", keyId: "KEY_T1", deviceId: "1AA5" }, state);
    
    expect(result.allowed).toBe(false);
    expect(result.error).toContain("钥匙当前不在操作员手中");
  });
});
```

---

## 12. 开发顺序建议（最短路径交付）

| 阶段 | 任务                                      | 验收标准                                   |
| :--- | :---------------------------------------- | :----------------------------------------- |
| 1    | 加载配置（topology/rules/scenario/loads） | 能解析所有 JSON 文件，无报错               |
| 2    | 实现 StateStore + Action + Reducer        | 能修改设备状态，支持快照/回滚              |
| 3    | 实现 RuleEngine（JSON-Logic 求值）        | 能阻断违规操作，返回 denyMessage           |
| 4    | 实现 PowerFlowSolver                      | 能正确计算 energized 状态                  |
| 5    | 跑通 S3 场景（最复杂）                   | ATS 反送 BUS3 全流程无报错                 |
| 6    | 跑通 S1/S2 场景                          | 联络转供全流程无报错                       |
| 7    | 添加回归测试 + 日志输出                   | 所有规则测试通过，日志格式符合规范         |
| 8    | 实现 LoadManager（负荷分级/冗余对）       | 能查询冗余状态，能返回减载建议             |

---

## 13. 禁止事项（重要）

| 禁止行为                                | 原因                                       |
| :-------------------------------------- | :----------------------------------------- |
| 把电气逻辑硬编码                        | 必须数据驱动，拓扑/规则改变不应改代码        |
| 绕过 RuleEngine 直接改 state            | 会导致安全规则失效                         |
| 默认允许并列                            | 多源可达必须被闭锁拦截                     |
| 简化"摇出/摇入"为单一开关动作           | 必须体现 `pos` 三态（DISCONNECTED/TEST/CONNECTED）|
| 忽略钥匙联锁逻辑                        | 钥匙是防止误操作的关键物理防线             |
| 使用非标准 JSON-Logic 语法              | 规则文件使用 jsonlogic，不能自定义扩展      |

---

## 14. Claude Code 执行指令（交付物清单）

请 Claude Code 按以下内容交付：

### 14.1 必须交付

- [ ] `sim-core` 可运行模块（含 CLI 或最小 Runner）
- [ ] 读取 JSON 配置并可执行动作、输出 energized 与日志
- [ ] 能运行 `scenario_S3_ATS_backfeed_BUS3.json` 到完成
- [ ] 完整测试集（至少覆盖 R1/R2/R3/R4/G1/G2 + S1/S2/S3 + 钥匙联锁）

### 14.2 交付文档

- [ ] 运行方式（例如 `npm test` / `dotnet test` / `python -m ...`）
- [ ] 示例输出（日志片段）
- [ ] 关键设计决策说明（简短即可）

---

## 附录

### A. 数据包位置

- 如果在本地环境拿到 `LV_sim_package_v1.0.zip`，请先解压并把 JSON 放到 `sim-core/config-data/` 或自选路径。
- 数据包实际位置：`d:\md\配电\LV_sim_package_v1.0\`

### B. 设备类型与外观差异

| 设备 ID | 类型                    | 外观特征                                     |
| :------ | :---------------------- | :------------------------------------------- |
| `1AA5`  | `ACB_DRAWOUT`           | 标准抽出式，红绿按钮 + 储能柄                  |
| `2AA5`  | `SWITCH_FIXED_ROTARY`   | **固定式**，黑色旋转手柄（无摇出）              |
| `3AA6`  | `ACB_DRAWOUT_WITH_LOTO` | 抽出式 + **"禁止合闸"挂牌**                    |
| `3AA7`  | `ATS_ASCO_BYPASS`       | ASCO 控制器面板 + **蓝色旁路手柄**             |

### C. 术语表

| 术语       | 全称 / 解释                                      |
| :--------- | :----------------------------------------------- |
| ACB        | Air Circuit Breaker（空气断路器）                |
| ATS        | Automatic Transfer Switch（自动转换开关）        |
| BBM        | Break-Before-Make（先断后合）                    |
| LOTO       | Lock Out / Tag Out（上锁挂牌）                   |
| JSON-Logic | 用于规则引擎的 JSON 表达式语法                   |
