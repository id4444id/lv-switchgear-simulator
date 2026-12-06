# 运行时职责与接口边界

架构迭代 A-03；记录于 2026-11-04，依据 A-01 起点快照及只读源码审查。此文是迁移契约，不表示后续重构已实现；并行修改后以源码和对应任务证据为准。

```mermaid
flowchart LR
 U["设备面板 / 三维手势 / TrainingPage"] --> B["SimBridge.dispatchInternal / submitCheck"]
 B --> R["ScenarioRunner.executeAction / submitCheck"]
 R --> E["ActionExecutor + RuleEngine + CabinetMechanism"]
 E --> S["StateStore：设备状态与版本"]
 R --> P["ProcedureEngine：检查证据"]
 R --> A["AssessmentEngine：评分与违规"]
 R --> F["FaultEngine / ServiceEngine / SimulationClock"]
 S --> N["SimBridge.notifyListeners"]
 N --> V["simStore.syncFromEngine → UI 投影"]
 R --> X["exportSession / restoreSession"]
 X --> O["SessionTools：文件导入导出"]
 U --> D["TrainingPage 自动演示 useEffect"]
 D --> B
```

| 模块与现有入口 | 当前责任 | 迁移后的唯一归属 |
| --- | --- | --- |
| sim-core/src/engine/ScenarioRunner.ts executeAction | 权限、故障预检、快照、执行、日志、评分、供电、事件 | 会话业务事务入口；不得由 UI 推断允许条件代替内核判断 |
| sim-core/src/state/StateStore.ts | 设备事实、版本、快照、恢复 | 普通命令经受控提交；配置初始化与完整会话恢复为另两类显式入口，getter 不泄露可变引用（B-02） |
| sim-core/src/engine/ProcedureEngine.ts submitCheck | 检查合法性、状态版本、证据 | 作业核对和进度真源；到分离位不等于已提交检查 |
| sim-core/src/engine/AssessmentEngine.ts | 分值、上限、去重、违规 | 评分唯一归属，不由 TrainingPage 加减分 |
| sim-core/src/engine/ServiceEngine.ts / FaultEngine.ts | 服务恢复等待、持续故障 | 故障、机械复位、保护复位独立；服务可用与母线带电分离 |
| sim-core/src/engine/TrainingSession.ts / SimulationClock.ts | 会话生命周期、统一仿真时间 | 暂停、速度、取消、恢复仅由会话推进；新增课程执行器归 D 批，页面不再执行业务等待 |
| frontend/src/bridge/SimBridge.ts dispatchInternal/loadScenario/notifyListeners | 意图转换、加载配置、创建会话、模式、订阅 | UI 边界适配；动作转换迁 actionAdapter；普通设备业务不在桥重复实现 |
| frontend/src/pages/TrainingPage.tsx | 初始化、交互反馈、目标镜像、提示、演示执行与核验 | 保留路由/布局/Toast/播放控件；D-02 迁出 subSteps 循环、START_GEN 等待、TRIGGER_GRID_RESTORED、verification 与补交检查；G-04 收敛显示投影 |
| frontend/src/store/simStore.ts | 引擎镜像及选中/面板/镜头 | 仅受控同步事实和 UI 自身状态；updateBreaker/updateSwitch/updateATS/updateNode/updateSources/updateGenerator 迁移/删除（B-02） |
| frontend/src/components/hmi/SessionTools.tsx | 文件副作用、用户反馈 | 只读导出/校验后提交导入，不自行替换设备字段 |

接口约定：

- 命令：核心 types/index.ts 定义 Action/ActionResult；前端 Action 意图经显式判别转换，未知命令及缺参必须拒绝。设备面板、三维、脚本共用相同规则，SCRIPT 仅有明确教学策略权限。
- 会话：exportSession 产出完整独立快照，restoreSession 校验 schema/config/mode 后原子提交；旧设备态 rollback 不能冒充完整回滚。B-03/B-04 收敛生命周期、计时器、评分、证据、故障、服务与事件游标，B-05 限制保留量。
- 课程：设备命令、检查、外部触发、时间推进归入统一协议（C）；D 批课程执行器产生同一协议，恢复后等待只用剩余仿真时间。practiceProgress 当前从 history/checks 推导提示，D-03 兼容期保留，调用迁完才能移除。
- 配置：sim-core/config-data 为源，frontend/public/data 只由 scripts/sync-config.mjs 生成；原厂资料只读。配置加载校验版本/引用，浏览器导出不能带入 fs/path。
- 投影：Bridge 订阅生成只读快照，UI 从快照读取设备事实、服务、进度、评分；本地 React 仅保存未提交手势与视觉过程，业务终态由内核接受后展示。
- 存储与重放：文件读写是外部副作用，导入失败不能覆盖有效会话；重放须使用版本化事件和确定性时间，现有操作日志不足以代表完整事件协议（C）。

兼容路径与删除条件：BrowserSimulation 无课程预览路径暂保留，正常课程走 ScenarioRunner；旧类型别名通过显式适配保留，完成调用迁移及兼容测试再删除；StateStore 设备快照可内部复用，但不再作为完整课程回滚的公开语义；前端直写接口须确认调用为零后删除，不能以隐藏按钮作为权限。

核查定位：ScenarioRunner.executeAction/submitCheck/exportSession/restoreSession、SimBridge.dispatchInternal/loadScenario/notifyListeners、TrainingPage.handleAction/handleResetDemo/自动演示 useEffect。文档不以行数目标拆文件，不在 A-03 实施代码迁移。
