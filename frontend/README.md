# 配电倒闸仿真前端

最新三维操作引导使用方式与专项验收见[三维操作引导改进](../docs/三维操作引导改进-20261105.md)。本轮示范步骤与画面同步（子动作特写、动作后保持、悬浮步骤编号、固定开关专用标签、虚拟支路/检查/服务工作区联动、ATS 高亮、编号限流、T2/T3 坐标回归、柜前三位置状态、第一视角/全景右侧面板分区、市电来源悬浮标与简洁联络线）见[倒闸演示同步改进](../docs/倒闸演示同步改进-20261105.md)。后续剩余缺口与优先级见[倒闸演示剩余缺口分析](../docs/倒闸演示剩余缺口分析-20261105.md)。

首页按倒闸操作、五防联锁、基础寻障、测量与趋势、资料研判和模型实验室分类，默认打开倒闸操作。分类数量按主题统计，主题内通过“练习情境”选择具体课程；全部课程保留完整入口。输入搜索词时跨类别搜索，再点击类别可缩小范围；URL 保留类别与关键词，支持刷新和浏览器返回。分类仅使用公开课程目录，新编号无法识别时进入“其他课程”。实现见 `src/bridge/courseCategories.ts` 和 `src/pages/HomePage.tsx`，专项检查见 `tests/home-categories.spec.ts`。

本机桌面和应用菜单已安装“配电仿真”，双击可自动准备构建并打开本地服务。入口与排查见[桌面快捷启动](../docs/桌面快捷启动.md)；本轮修复、分阶段UI覆盖及实际桌面端口验收见[桌面启动与集成UI密集测试](../docs/桌面启动与集成UI密集测试-20261105.md)。

在项目根执行 `npm --prefix frontend run dev`。predev 先同步配置再构建核心，Vite 从 `../sim-core/dist/browser.js` 消费内核。修改内核源码后重新构建内核并重启 Vite（需要时加 `--force`）刷新优化缓存。

| 命令（根目录） | 覆盖 |
| --- | --- |
| npm run sync-config:check | 配置源和生成数据一致 |
| npm run verify:core | 配置、核心构建、Jest、内核集成 |
| npm run verify:frontend | 配置、核心构建、前端类型检查和构建 |
| npm run verify | 核心验证后前端构建；使用 verify:frontend:built 避免重复构建 |
| npm run lint:frontend | 全前端 ESLint |
| npm run verify:release | verify → lint → 前端页面测试，任一失败非零退出 |

`verify:frontend:built` 和 frontend 的 `build:compiled` 是内部入口，要求当前核心 dist 已构建。直接构建前端应使用 `npm --prefix frontend run build`，其 prebuild 自动刷新配置和内核。

页面测试使用系统 Chrome。Playwright webServer 启动 Vite preview 的 `127.0.0.1:5173`；preview 读取现有 frontend/dist，因此单独执行 `npm run test:e2e:frontend` 前必须先构建。非 CI 可复用现有 5173 服务，须确认该服务属于当前工作区且内容是新构建；CI 不复用服务。

内核集成虽然使用 Playwright 框架，但不等于真实浏览器页面验收；verify 不包含 lint 或页面。已有核心、真实页面和长会话验收按各自源码/配置及覆盖范围保存，不能把一次历史总数作为后续改动的通过证明。当前分项结果与覆盖范围见[架构对账](../docs/architecture-iteration-evidence/G-current-reconciliation/reconciliation.md)，分层命令见 `../docs/architecture-iteration-evidence/A-04/commands.md`。


寻障课程入口、完成条件和模型边界见[使用说明](../docs/寻障课程使用与模型边界-20261104.md)及[任务状态](../docs/寻障课程任务状态-20261104.md)。当前包括基础寻障、CA01—04受限虚拟案例和DX09—DX14动态教学实课；原DX09/DX13记录阅读课作为独立题材保留，不能替代动态实课。具体已开放模式及先修以公开课程目录为准，不能凭内部变体ID认定公开开放。

学员验电工具更换已通过正式库存/备件身份、退役关联、授权与真实前检—三相—后检链实现；取消、更换、选柜或“查看测点”均不自动产生有效验电证据。安全许可仍检查当前有效证据，长流程证据过期应重新核票/复验，不能用旧观察或延长门槛替代。

动态读数限于明确虚拟profile，控制档位、授权维修/专业交接、新观测趋势与服务复核分别记录。真实现场组别、附件或参数未核时保留UNKNOWN，不能补0或声称实机校准；资料阅读、判断受支持或正常观察均不等于实体隔离、维修和复役许可。自由模型实验及资料课与正式实课分别标注。

当前存档支持完整恢复文件和IndexedDB事务保存，快速同步缓存与完整文件容量不同；恢复后保持暂停。坏文件、配置/模式不匹配或保存失败会明确拒绝并保留原会话。完整审查档、学员报告与恢复文件用途不同，按界面对应入口导出。

当前架构40/40的逐条闭合依据见[架构最终对账](../docs/architecture-iteration-evidence/G-current-reconciliation/reconciliation.md)；最终交付范围与教学边界见[寻障终验记录](../docs/寻障课程终验记录-20261104.md)，精确命令/输入摘要及分层覆盖见[发布验证](../docs/diagnostic-evidence/batch-g-final/release-verification.json)。软件渲染平台性能证据不代表现场设备或所有硬件认证；独立历史规划细项不按总数自动销项。

当前任务总入口：[项目当前验收总览](../docs/项目当前验收总览-20261105.md)。已关闭的当前执行清单与更早阶段的规划、失败记录分别保留，继续工作前先读此索引。
