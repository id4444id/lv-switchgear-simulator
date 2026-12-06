import {diagnosticPointLabel} from '../components/diagnostics/diagnosticLabels';
import {clearInspectionFocus} from '../store/inspectionFocusStore';
import {serviceMapForDiagnosticScenario} from 'lv-switchgear-sim-core';
import {learnerDiagnosticJournal} from 'lv-switchgear-sim-core';
import type {TeachingMeasurementConfig,CaseMaterials,CaseConclusion} from 'lv-switchgear-sim-core';
import type { DiagnosticConfig } from 'lv-switchgear-sim-core';
import type { DiagnosisSubmission, MaintenanceRequest, VerificationResult } from 'lv-switchgear-sim-core';
/**
 * SimBridge - 仿真引擎桥接器
 *
 * 运行时架构（v3）：
 * - 未加载场景：BrowserSimulation（自由操作模式）
 * - 已加载场景：ScenarioRunner（与 CLI 完全同一运行时——事件调度、目标判定、
 *   评分、钥匙联锁全部由内核 ScenarioRunner 承担，浏览器不再自行拼装状态）
 *
 * 入口边界（状态写入只有三条路）：
 * - 学员操作 → dispatch()（含类型/参数校验与稳定错误码）
 * - 场景初始化 → loadScenario()/resetScenario()（内核 resetWithScenario/initFromTopology，
 *   保证重复加载得到确定初态）
 * - 教员事件 → simulateUtilityLoss/simulateGeneratorStart/simulateUtilityRestore
 * 内部引擎实例不再对外暴露（getSimulation/getRuleEngine 已移除）。
 */

import { projectSafetyReport } from '../components/safety/safetyReport';
import { deviceEvidenceReport } from '../config/deviceEvidence';
import { shareReadonly } from './readonlyProjection';
import { deviceOperations } from '../animation/deviceOperation';
import { toCoreAction } from './actionAdapter';
import { BrowserConfigProvider } from './configProvider';
import type { ScenarioCatalogEntry } from './configProvider';
import type { ActionResult as UIActionResult } from '../types';

import { ReplayEngine, replayInputFromSnapshot, BrowserSimulation, ScenarioRunner, TrainingSession, SessionClock, cabinetFor, resolveEffectiveDeviceProfile } from 'lv-switchgear-sim-core';

import type {
    GlobalState,
    Action, ActionResult as CoreActionResult, SafetyAction, SafetyActionOption, SafetyActionPreview, SafetyRuntimeView,
    TopologyConfig,
    RulesConfig,
    FivePreventionConfig,
    Scenario,
    DeviceProfilesConfig,
    SessionSnapshot, CabinetState, CabinetOperation, CabinetControlAction,
} from 'lv-switchgear-sim-core';

// 前端 ActionResult（扩展内核 ActionResult：错误码 + 当前分数）
export type FrontendActionResult = UIActionResult;

export interface SafetyWorkspaceProjection { runtime: SafetyRuntimeView; definition: FivePreventionConfig | null; actions: SafetyActionOption[]; epoch: string; paused: boolean; busy: boolean }

type StateListener = (state: GlobalState) => void;
const EMPTY_SAFETY_ACTIONS=shareReadonly<SafetyActionOption[]>(undefined,[]);

// ============ SimBridge 类 ============

export class SimBridge {
    private configProvider: BrowserConfigProvider | null = null;
    private loadGeneration = 0;
    private operationEpoch = 0;
    private commandSequence = 0;
    private simulation: BrowserSimulation | null = null;
    private runner: ScenarioRunner | null = null;
    private session: TrainingSession | null = null;
    private mode: 'demo' | 'practice' | 'exam' = 'practice';
    private deviceProfiles: DeviceProfilesConfig | null = null;
    private serviceMap: unknown = null;
    private teachingDefinitions?: TeachingMeasurementConfig;
    private caseMaterials?: CaseMaterials;
    private diagnostics: DiagnosticConfig | undefined;
    private fivePrevention: FivePreventionConfig | undefined;
    private scenario: Scenario | null = null;
    private currentScenarioId: string | null = null;
    private topology: TopologyConfig | null = null;
    private rules: RulesConfig | null = null;
    private listeners: Set<StateListener> = new Set();
    private notificationDepth=0;
    private notificationPending=false;
    private readonlyState?: GlobalState;
    private rawReadonlyState?: Readonly<GlobalState>;
    private courseView: ReturnType<ScenarioRunner['getCourseView']> | null = null;
    private safetySession: TrainingSession | null = null;
    private safetyDefinition: FivePreventionConfig | null = null;
    private safetyPublication = 0;
    private safetyRuntimeCache?: { publication:number; epoch:string; view:SafetyRuntimeView };
    private safetyActionCache=new Map<string,{publication:number;epoch:string;options:SafetyActionOption[]}>();
    private safetyWorkspaceStamps = new Map<string, string>();
    private safetyViews = new Map<string, ReturnType<SimBridge['makeSafetyWorkspace']>>();
    private cabinetViews = new Map<string, ReturnType<SimBridge['makeCabinetView']>>();

    /** No mutable core objects escape; equal device/section references survive other state changes. */
    getReadonlyState(): GlobalState {
        const raw = this.active()?.getReadonlyState();
        if (raw && raw === this.rawReadonlyState && this.readonlyState) return this.readonlyState;
        this.rawReadonlyState = raw;
        this.readonlyState = shareReadonly(this.readonlyState, raw ?? this.getState());
        return this.readonlyState;
    }

    private makeCabinetView(deviceId: string, busId?: string) {
        const state = this.getReadonlyState();
        return { cabinet: cabinetFor(state, deviceId), device: state.breakers[deviceId] ?? state.switches[deviceId] ?? state.ats[deviceId],
            node: busId ? state.nodes[busId] : undefined, symptoms: this.getDeviceSymptoms(deviceId), diagnostic: this.getDiagnosticView(deviceId),
            paused: this.isPaused(), mode: this.mode, scenarioId: this.currentScenarioId, historyCount: this.getCoreHistory(deviceId).length };
    }

    getCabinetView(deviceId: string, busId?: string) {
        const key = `${deviceId}/${busId ?? ''}`;
        const view = shareReadonly(this.cabinetViews.get(key), this.makeCabinetView(deviceId, busId));
        this.cabinetViews.set(key, view);
        return view;
    }

    subscribeCabinet(deviceId: string, listener: () => void, busId?: string): () => void {
        let previous = this.getCabinetView(deviceId, busId);
        return this.subscribe(() => {
            const next = this.getCabinetView(deviceId, busId);
            if (next !== previous) { previous = next; listener(); }
        });
    }

    /**
     * 初始化仿真器
     */
    async initialize(): Promise<void> {
        const generation = ++this.loadGeneration;
        const provider = await BrowserConfigProvider.create();
        const { topology, rules, deviceProfiles, serviceMap, fivePrevention, diagnostics } = provider.shared;
        // 构造失败不能先发布新配置，原运行时和未提交租约保持完整。
        const simulation = new BrowserSimulation({ topology, rules }, { deviceProfiles });
        if (generation !== this.loadGeneration) { simulation.stop(); throw new Error('初始化已取消'); }
        this.interruptPendingActions();
        deviceOperations.releaseSessionLeases();
        this.session?.destroy(); this.simulation?.stop();
        this.session = null; this.runner = null; this.scenario = null; this.currentScenarioId = null;
        this.configProvider = provider; this.topology = topology; this.rules = rules;
        this.deviceProfiles = deviceProfiles ?? null; this.serviceMap = serviceMap; this.fivePrevention = fivePrevention; this.diagnostics = diagnostics;
        this.simulation = simulation;
        this.notifyListeners();
    }

    /** 当前活动运行时：场景优先（与 CLI 同一 ScenarioRunner），否则自由模式 */
    private active(): BrowserSimulation | ScenarioRunner | null {
        return this.runner ?? this.simulation;
    }

    /**
     * 获取当前状态
     */
    getState(): GlobalState {
        const sim = this.active();
        if (!sim) {
            return {
                nodes: {},
                breakers: {},
                switches: {},
                ats: {},
                keys: {},
                sources: { utilityA_ok: true, utilityB_ok: true, gen: { running: false, ready: false } },
                gen: { running: false, ready: false },
                timestamp: 0
            };
        }
        return sim.getState();
    }

    getObjectiveResults() {
        return this.runner?.checkObjectives() ?? [];
    }

    /**
     * 获取拓扑配置
     */
    getTopology(): TopologyConfig | null {
        return this.topology;
    }

    /**
     * 派发动作 —— 学员/演示操作的唯一命令入口
     * 一次调用只产生一次状态迁移；入参问题返回稳定错误码。
     */
    dispatch(
        action: { type: string; deviceId: string; payload?: Record<string, unknown> },
        operator: 'TRAINEE' | 'SCRIPT' = 'TRAINEE'
    ): FrontendActionResult {
        if (deviceOperations.getSnapshot(action.deviceId).busy && !deviceOperations.isOwnedCommit(action.deviceId)) {
            return { success: false, blocked: true, status: 'REJECTED', reasonCode: 'DEVICE_BUSY', category: 'mechanical', message: '本设备已有操作进行中，请等待完成或取消' };
        }
        return this.withCoalescedNotifications(()=>this.dispatchInternal(action, operator, false));
    }

    /**
     * 结算未完成的机械动画（D-04）：切柜/卸载时补发 RACK_READY / RACK_STOWED。
     * 这不是学员操作，不受暂停阻止——否则公共摇柄会永久停在 INSERTING/RETURNING。
     */
    settleCabinetMotion(deviceId: string): void {
        const motion = this.getCabinet(deviceId)?.racking?.toolMotion;
        if (motion === 'INSERTING') {
            this.dispatchInternal({ type: 'CABINET_CONTROL', deviceId, payload: { operation: 'RACK_READY' } }, 'SCRIPT', true);
        } else if (motion === 'RETURNING') {
            this.dispatchInternal({ type: 'CABINET_CONTROL', deviceId, payload: { operation: 'RACK_STOWED' } }, 'SCRIPT', true);
        }
    }

    private dispatchInternal(
        action: { type: string; deviceId: string; payload?: Record<string, unknown> },
        operator: 'TRAINEE' | 'SCRIPT',
        allowPaused: boolean
    ): FrontendActionResult {
        const sim = this.active();
        if (!allowPaused && this.session?.clock.isPaused()) return { success: false, blocked: true, message: '会话已暂停，请先继续' };
        if (!sim) {
            return { success: false, blocked: true, message: '仿真引擎未初始化', errorCode: 'ENGINE_NOT_READY' };
        }

        const adapted = toCoreAction(action);
        if (!adapted.ok) return { success: false, blocked: false, message: adapted.message, errorCode: adapted.errorCode };
        const coreAction: Action = { ...adapted.action, commandId: `ui-${this.operationEpoch}-${++this.commandSequence}` };

        const result = 'executeAction' in sim && sim instanceof ScenarioRunner
            ? sim.executeAction(coreAction, this.mode === 'demo' && operator === 'SCRIPT' ? 'SCRIPT' : 'TRAINEE')
            : (sim as BrowserSimulation).executeAction(coreAction);

        // 通知监听器（成功且确有变化才触发 UI 刷新）
        {
            this.notifyListeners();
        }

        return {
            success: result.success,
            status: result.status,
            reasonCode: result.reasonCode,
            category: result.category,
            blocked: !result.allowed,
            noChange: result.noChange,
            message: result.error,
            ruleId: result.ruleViolation?.ruleId,
            score: this.runner ? this.runner.getScore() : undefined
        };
    }

    /**
     * 加载场景：内核 ScenarioRunner 承担初态、事件调度（含 T+0）、目标与评分。
     * 重复加载/切换场景都会得到确定初态，旧运行器的定时器先停止。
     */
    async loadScenario(scenarioId: string, mode: 'demo' | 'practice' | 'exam' = this.mode): Promise<Scenario> {
        const generation = ++this.loadGeneration;
        const provider = this.configProvider;
        if (!provider || !this.topology || !this.rules) throw new Error('仿真引擎未初始化');
        const { scenario, diagnostics, deviceProfiles, teachingMeasurements, caseMaterials } = await provider.preloadScenario(scenarioId);
        const entry = provider.catalog.scenarios.find(item => item.id === scenario.id);
        if (!entry?.modeOptions[mode]) throw new Error(`课程不支持当前模式: ${mode}`);
        if (generation !== this.loadGeneration) throw new Error('场景加载已取消');
        const activation = { ready: false };
        const session = new TrainingSession({ topology: this.topology, rules: this.rules, scenario,
            teachingMeasurements,caseMaterials,
            mode, deviceProfiles, serviceMap: serviceMapForDiagnosticScenario(scenario,this.serviceMap as Parameters<typeof serviceMapForDiagnosticScenario>[1],this.topology),
            fivePrevention: scenario.fivePrevention?.enabled ? this.fivePrevention : undefined,
            diagnostics: scenario.diagnostics?.enabled ? diagnostics : undefined,
            onStateChange: () => { if (activation.ready && this.session === session) this.notifyListeners(); } });
        // start也可能拒绝T+0配置；候选没有通过前不取消当前动作或销毁原会话。
        try { session.start(); }
        catch (error) { session.destroy(); throw error; }
        this.interruptPendingActions();
        deviceOperations.releaseSessionLeases();
        this.session?.destroy(); this.simulation?.stop();
        this.session = session; this.runner = session.runner; this.scenario = scenario; this.diagnostics = diagnostics; this.teachingDefinitions=teachingMeasurements;this.caseMaterials=caseMaterials; this.deviceProfiles = deviceProfiles ?? null;
        activation.ready = true;
        this.mode = mode; this.currentScenarioId = scenarioId;
        this.notifyListeners();
        return {...scenario,name:entry.name};
    }

    /**
     * 重置当前场景：重建运行器（回到确定初态、清空违规与计分、重排事件）
     */
    async resetScenario(): Promise<Scenario | null> {
        if (!this.currentScenarioId) return null;
        return this.loadScenario(this.currentScenarioId);
    }

    /**
     * 停止当前场景运行时（离开页面时调用）：取消全部事件定时器
     */
    stopScenario(): void {
        this.loadGeneration++;
        this.operationEpoch++;
        deviceOperations.releaseSessionLeases();
        this.session?.destroy();
        this.session = null;
        this.runner = null;
    }

    injectDeviceFault(deviceId: string, kind: 'protection' | 'controlPower' | 'chargeMotor') {
        if (!this.runner || this.mode === 'exam' || this.isPaused()) return { success: false, message: '当前模式或暂停状态不允许教员注入' };
        const result = this.runner.injectDeviceFault(deviceId, kind, 'SYSTEM'); this.notifyListeners(); return result;
    }
    checkDeviceFault(deviceId: string, check: string) {
        if (!this.runner || this.isPaused()) return { success: false, message: '请先继续会话' };
        return this.runner.checkDeviceFault(deviceId, check);
    }
    clearDeviceFault(deviceId: string) {
        if (!this.runner || this.mode === 'exam' || this.isPaused()) return { success: false, message: '当前模式或暂停状态不允许教员处置' };
        const result = this.runner.clearDeviceFault(deviceId, 'SYSTEM'); this.notifyListeners(); return result;
    }
    /** Only fixed, scoped instructor scenarios are exposed; clients never choose SYSTEM or a fault target. */
    getTeachingSafetyFaultControls(deviceId: string): Array<{ kind: 'VOLTAGE_TOOL_FAILURE' | 'INDICATOR_FAILURE'; targetId: string; faultId: string; active: boolean; canInject: boolean; canClear: boolean }> {
        if (!this.runner || this.mode === 'exam' || !this.isDiagnosticEnabled()) return [];
        const definition = this.getSafetyDefinition(), view = this.getSafetyView();
        if (!definition || !view.enabled || !view.state.enabled) return [];
        const devices = definition.devices.filter(device => view.deviceIds.includes(device.id) && (device.id === deviceId || device.mainSwitchId === deviceId));
        if (devices.length !== 1) return [];
        const device = devices[0];
        const bindings = (this.diagnostics?.measurement.points ?? []).filter(point => point.targetId === device.mainSwitchId && point.capability === 'SUPPORTED'
            && (point.field === 'voltage-tool-condition' || point.field === 'voltage-test-status') && !!point.safetyToolId && !!point.safetyRegionId
            && device.regionIds.includes(point.safetyRegionId) && view.regionIds.includes(point.safetyRegionId));
        const pairs = [...new Set(bindings.map(point => `${point.safetyToolId}\n${point.safetyRegionId}`))];
        const candidates: Array<{ kind: 'VOLTAGE_TOOL_FAILURE' | 'INDICATOR_FAILURE'; targetId: string }> = [];
        for(const pair of pairs){
            const [toolId,regionId]=pair.split('\n');
            const tool=definition.voltageTools.find(item=>item.id===toolId),region=definition.regions.find(item=>item.id===regionId);
            if(!tool || !region || !tool.voltageDomainIds.includes(region.voltageDomainId) || !view.state.voltageTools[toolId])continue;
            if(!candidates.some(item=>item.kind==='VOLTAGE_TOOL_FAILURE'&&item.targetId===toolId))candidates.push({kind:'VOLTAGE_TOOL_FAILURE',targetId:toolId});
            for(const point of definition.voltageTestPoints.filter(point=>point.regionId===regionId))if(!candidates.some(item=>item.kind==='INDICATOR_FAILURE'&&item.targetId===point.id))candidates.push({kind:'INDICATOR_FAILURE',targetId:point.id});
        }
        return candidates.map(({kind,targetId}) => {
            const faultId = `teaching:safety:${device.mainSwitchId}:${kind}:${targetId}`;
            const fault = view.state.enabled ? view.state.faults[faultId] : undefined;
            const owned = !fault || fault.kind === kind && fault.targetId === targetId;
            const active = view.state.enabled && Object.values(view.state.faults).some(item => item.active && item.kind === kind && item.targetId === targetId);
            const ownActive = owned && !!fault?.active;
            return {kind,targetId,faultId,active,canInject:owned && !active && !this.isPaused(),canClear:ownActive && !this.isPaused()};
        });
    }
    injectTeachingSafetyFault(deviceId: string, kind: 'VOLTAGE_TOOL_FAILURE' | 'INDICATOR_FAILURE',targetId?:string) {
        const candidates=this.getTeachingSafetyFaultControls(deviceId).filter(item=>item.kind===kind && (targetId===undefined || item.targetId===targetId));
        const control=candidates.length===1?candidates[0]:undefined;
        if (!control?.canInject || !this.runner) return { success:false, message:'当前模式、暂停状态或五防诊断绑定不允许教员注入。' };
        const result = this.runner.dispatchInput({kind:'COMMAND',action:{type:'SAFETY_FAULT_INJECT',faultId:control.faultId,targetId:control.targetId,faultKind:control.kind}},'SYSTEM');
        this.notifyListeners(); return { ...result, message:result.success ? '已注入教员情境故障；按实际状态重新检查工具与验电。' : ('error' in result ? result.error : undefined) ?? '教员注入被拒绝。' };
    }
    clearTeachingSafetyFault(deviceId: string, kind: 'VOLTAGE_TOOL_FAILURE' | 'INDICATOR_FAILURE',targetId?:string) {
        const candidates=this.getTeachingSafetyFaultControls(deviceId).filter(item=>item.kind===kind && (targetId===undefined || item.targetId===targetId));
        const control=candidates.length===1?candidates[0]:undefined;
        if (!control?.canClear || !this.runner) return { success:false, message:'当前模式、暂停状态或故障归属不允许教员清场。' };
        const result = this.runner.dispatchInput({kind:'COMMAND',action:{type:'SAFETY_FAULT_CLEAR',faultId:control.faultId}},'SYSTEM');
        this.notifyListeners(); return { ...result, message:result.success ? '教员清场，不算学员维修；旧验电证据不复活，必须重新前检、逐点逐相验电与后检。' : ('error' in result ? result.error : undefined) ?? '教员清场被拒绝。' };
    }
    getCaseView(){return this.runner?.getCaseView()??null;}
    readCaseReport(reportId:string){return this.runner?.dispatchInput({kind:'CASE_DIAGNOSTIC',operation:'READ',reportId})??{success:false,message:'案例未加载'};}
    submitCaseConclusion(conclusion:CaseConclusion){const result=this.runner?.dispatchInput({kind:'CASE_DIAGNOSTIC',operation:'SUBMIT',conclusion})??{success:false,message:'案例未加载'};return this.isAssessmentFeedbackVisible()?result:{...result,message:'判断已收录，结束后评阅'};}
    getDisplaySupply(deviceId:string){return this.getDeviceProfile(deviceId)?.attachments.some(item=>item.id==='displaySupplyControl'&&item.installed)?{powered:this.getState().cabinets?.[deviceId]?.auxiliaryPower}:null;}
    restoreDisplaySupply(deviceId:string){const result=this.runner?.dispatchInput({kind:'COMMAND',action:{type:'RESTORE_DISPLAY_SUPPLY',deviceId}});return {success:result?.success??false,message:result?.error??(result?.success?'辅助显示电源已恢复，母线状态仍需独立核验':'操作未完成')};}
    getControlSelector(deviceId:string) {const profile=this.getDeviceProfile(deviceId);const declared=profile?.attachments.some(item=>item.id==='controlSelector'&&item.installed);return declared?{mode:this.getState().breakers[deviceId]?.control_mode??'UNKNOWN'}:null;}
    setControlMode(deviceId:string,mode:'LOCAL'|'REMOTE'){const result=this.runner?.dispatchInput({kind:'COMMAND',action:{type:'SET_CONTROL_MODE',deviceId,mode}});return result?{...result,message:result.error??(result.success?'控制选择器挡位已提交':'挡位未改变，请核对条件')}:{success:false,message:'请先加载课程'};}
    getTeachingWaits(){return [...new Set(this.scenario?.course?.steps.flatMap(step=>step.instructions.flatMap(instruction=>instruction.input?.kind==='ADVANCE_TIME'?[instruction.input.durationMs]:[]))??[])];}
    advanceTeachingTime(durationMs:number){if(!this.getTeachingWaits().includes(durationMs))return {success:false,message:'本课程未声明这段观察等待'};return this.runner?.dispatchInput({kind:'ADVANCE_TIME',durationMs})??{success:false,message:'请先加载课程'};}
    applyTeachingSetting(modelId:string,settingId:string){return this.runner?.dispatchInput({kind:'TEACHING_SETTING',modelId,settingId})??{success:false,message:'模型未加载'};}
    observeTeaching(pointId:string){return this.runner?.dispatchInput({kind:'TEACHING_OBSERVE',pointId})??{success:false,message:'模型未加载'};}
    getTeachingView(){return (this.runner?.getTeachingView()??[]).map(model=>({...model,controls:(this.scenario?.teachingMeasurements?.controls??[]).filter(control=>control.modelId===model.id).flatMap(control=>control.settingIds.map(settingId=>({settingId,label:this.teachingDefinitions?.scenes.find(scene=>scene.sceneId===this.scenario?.id)?.models.find(spec=>spec.id===model.id)?.virtualSettings?.find(setting=>setting.id===settingId)?.label??'按声明流程重启教学负荷',kind:control.kind})))}));}
    getDiagnosticView(deviceId: string) { return this.runner?.getDiagnosticView(deviceId) ?? null; }
    isDiagnosticEnabled(): boolean { return !!this.runner?.isDiagnosticsEnabled(); }
    isAssessmentFeedbackVisible():boolean {return this.mode!=='exam' || this.isComplete();}
    getDiagnosticCheckOptions(targetId:string) {
        const scope=this.scenario?.fivePrevention;
        const requested=new Set(this.scenario?.course?.steps.flatMap(step=>step.instructions.flatMap(instruction=>instruction.input?.kind==='DIAGNOSTIC' && instruction.input.operation==='OBSERVE' ? [instruction.input.request.pointId]:[]))??[]);
        const models=this.teachingDefinitions?.scenes.find(scene=>scene.sceneId===this.scenario?.id)?.models??[];
        const modelPoints=new Set(models.flatMap(model=>[model.pointId,...('responsePointId'in model && model.responsePointId?[model.responsePointId]:[]),...(model.parameterPoints??[]).map(point=>point.pointId)]));
        return (this.diagnostics?.measurement.points??[]).filter(point=>point.targetId===targetId && point.capability==='SUPPORTED'
            && (!point.safetyToolId || scope?.enabled && !!point.safetyRegionId && scope.regionIds.includes(point.safetyRegionId))
            && (point.field!=='teaching-model' || modelPoints.has(point.id))
            && (point.field!=='basic-state' || requested.has(point.id)))
            .map(point=>({pointId:point.id,checkItem:point.checkItems[0],label:diagnosticPointLabel(point.id,point.checkItems[0],point.label),toolId:point.toolIds?.[0]}));
    }
    getDiagnosticChecks(targetId: string): string[] {return [...new Set(this.getDiagnosticCheckOptions(targetId).map(point=>point.checkItem))];}
    getDiagnosticCauseOptions(targetId:string) {
        const labels:Record<string,string>={historicalIndication:'历史指示与当前状态分离',keyPrerequisite:'正常钥匙条件',lotoPrerequisite:'正常挂牌闭锁',mechanismBlocked:'机构受阻，停止操作',generatorStartFailed:'启动系统异常，专业交接',normalATSIncomingInterlock:'ATS与进线正常联锁',normalGeneratorReadinessWindow:'发电机正常就绪等待',branchBoundary:'支路供电边界',caseSafetyWorkflow:'资料与实体安全工作单',feedbackUnavailable:'反馈不足，停止进入并交接',positionIndicator:'外置位置指示异常',normalKeyCondition:'钥匙正常闭锁条件',normalModeCondition:'控制方式与指令来源条件',normalSupplyPrerequisite:'正常供电操作前提',normalITDelay:'服务正常恢复延时',normalITAvailable:'本次服务状态正常',normalBranchOpen:'支路正常分断条件',normalBranchServiceAvailable:'支路服务已可用',normalDisplaySupply:'指示与实际供电需交叉核对',normalDisplayAvailable:'独立供电观察正常',normalATSOutputPrerequisite:'ATS输出路径操作条件',normalATSServiceRecovery:'ATS送电后的服务恢复',normalGeneratorStartPrerequisite:'发电机启动前提',generatorStartSystem:'启动系统范围待专业确认',localDeviceFailure:'负荷自身控制部件异常',ventilationCondition:'通风条件',branchVoltageDrop:'本支路电压变化',externalPositionIndicator:'外置位置指示器',unknownConnectionMapping:'上游接线组别资料不足'};
        const seen=new Set<string>();return (this.diagnostics?.catalog.diagnosisRules??[]).filter(rule=>rule.targetId===targetId && !rule.causeCategory.includes(':') && !seen.has(rule.causeCategory) && !!seen.add(rule.causeCategory)).map(rule=>({value:rule.causeCategory,label:rule.label??labels[rule.causeCategory]??rule.causeCategory,conclusion:rule.conclusion}));
    }
    getDiagnosticDispositions(targetId:string) {const declared=this.scenario?.course?.steps.flatMap(step=>step.instructions.flatMap(instruction=>instruction.input?.kind==='DIAGNOSTIC'&&instruction.input.operation==='MAINTAIN'?[instruction.input.request.actionId]:[]))??[];return (this.diagnostics?.catalog.maintenanceDefinitions??[]).filter(item=>item.targetId===targetId && (!declared.length || declared.includes(item.id))).map(({id,componentId,kind})=>({id,componentId,kind}));}
    observeDiagnosticPoint(targetId:string,pointId:string) {
        const point=this.getDiagnosticCheckOptions(targetId).find(point=>point.pointId===pointId);
        if(!point || !this.runner)return {success:false,message:'本课程未提供此测点'};
        return this.runner.dispatchInput({kind:'DIAGNOSTIC',operation:'OBSERVE',request:{targetId,pointId,checkItem:point.checkItem,...(point.toolId?{toolId:point.toolId}:{})}}) as {success:boolean;message:string;data?:unknown};
    }
    observeDiagnostic(targetId: string, checkItem: string) {
        if (!this.runner) return { success: false, message: '请先加载课程' };
        const option=this.getDiagnosticCheckOptions(targetId).find(point=>point.checkItem===checkItem);
        const point=this.diagnostics?.measurement.points.find(point=>point.id===option?.pointId);
        return this.runner.dispatchInput({ kind: 'DIAGNOSTIC', operation: 'OBSERVE', request: { targetId, pointId: point?.id ?? `${targetId}:${checkItem}`, checkItem, ...(point?.toolIds?.[0] ? {toolId:point.toolIds[0]} : {}) } }) as { success: boolean; message: string; data?: unknown };
    }
    submitDiagnostic(submission: DiagnosisSubmission) {
        if (!this.runner) return { success: false, message: '请先加载课程' };
        const result=this.runner.dispatchInput({ kind: 'DIAGNOSTIC', operation: 'SUBMIT', submission }) as { success: boolean; message: string; data?: unknown };
        return this.isAssessmentFeedbackVisible()?result:{...result,message:'判断已收录，结束后评阅'};
    }
    maintainDiagnostic(request: MaintenanceRequest) {
        if (!this.runner) return { success: false, message: '请先加载课程' };
        return this.runner.dispatchInput({ kind: 'DIAGNOSTIC', operation: 'MAINTAIN', request }) as { success: boolean; message: string; data?: unknown };
    }
    verifyDiagnostic(targetId: string, evidenceIds: string[], endpoint: VerificationResult['endpoint']) {
        if (!this.runner) return { success: false, message: '请先加载课程' };
        return this.runner.dispatchInput({ kind: 'DIAGNOSTIC', operation: 'VERIFY', targetId, evidenceIds, endpoint }) as { success: boolean; message: string; data?: unknown };
    }
    getDiagnosticSessionKey(): string {
        return `${this.operationEpoch}/${this.session?.sessionId ?? 'none'}`;
    }
    getSafetyEpoch(): string {
        const session = this.session && !this.session.isDestroyed() ? this.session : null;
        return `${this.operationEpoch}/${session?.sessionId ?? 'none'}/${session?.getOperationEpoch() ?? 0}`;
    }
    getSafetyView(): SafetyRuntimeView {
        const epoch=this.getSafetyEpoch(),cached=this.safetyRuntimeCache;
        if(cached?.publication===this.safetyPublication&&cached.epoch===epoch)return cached.view;
        const view=shareReadonly<SafetyRuntimeView>(cached?.view, (this.session && !this.session.isDestroyed() ? this.session.getSafetyView() : undefined) ?? { enabled: false, deviceIds: [], regionIds: [], state: { enabled: false } });
        this.safetyRuntimeCache={publication:this.safetyPublication,epoch,view};
        return view;
    }
    getSafetyDefinition(): FivePreventionConfig | null {
        const session = this.session && !this.session.isDestroyed() ? this.session : null;
        if (this.safetySession !== session) {
            this.safetySession = session; this.safetyViews.clear(); this.safetyWorkspaceStamps.clear(); this.safetyActionCache.clear();
            this.safetyDefinition = shareReadonly(undefined, session?.getSafetyDefinition() ?? null);
        }
        return this.safetyDefinition;
    }
    getSafetyActionOptions(deviceId: string): SafetyActionOption[] {
        if(!this.session || this.session.isDestroyed()){this.safetyActionCache.clear();return EMPTY_SAFETY_ACTIONS;}
        const epoch=this.getSafetyEpoch(),cached=this.safetyActionCache.get(deviceId);
        if(cached?.publication===this.safetyPublication&&cached.epoch===epoch)return cached.options;
        const options=shareReadonly(undefined,this.session.getSafetyActionOptions(deviceId));
        this.safetyActionCache.set(deviceId,{publication:this.safetyPublication,epoch,options});
        return options;
    }
    private makeSafetyWorkspace(deviceId: string): SafetyWorkspaceProjection {
        const main = this.getSafetyDefinition()?.devices.find(device => device.id === deviceId)?.mainSwitchId;
        const busy = deviceOperations.getSnapshot(deviceId).busy || (!!main && deviceOperations.getSnapshot(main).busy);
        return { runtime: this.getSafetyView(), definition: this.getSafetyDefinition(),
            actions: deviceId ? this.getSafetyActionOptions(deviceId) : EMPTY_SAFETY_ACTIONS, epoch: this.getSafetyEpoch(), paused: this.isPaused(), busy };
    }
    getSafetyWorkspace(deviceId = '') {
        const main = this.getSafetyDefinition()?.devices.find(device => device.id === deviceId)?.mainSwitchId;
        const operation = deviceOperations.getSnapshot(deviceId), mainOperation = deviceOperations.getSnapshot(main ?? '');
        const stamp = `${this.safetyPublication}/${this.getSafetyEpoch()}/${operation.id}:${operation.phase}:${operation.busy}/${mainOperation.id}:${mainOperation.phase}:${mainOperation.busy}`;
        const previous = this.safetyViews.get(deviceId);
        if (previous && this.safetyWorkspaceStamps.get(deviceId) === stamp) return previous;
        // Each child is already a frozen bridge projection. Preserve those
        // identities instead of cloning/walking the complete safety graph again.
        const candidate=this.makeSafetyWorkspace(deviceId);
        const next=previous&&previous.runtime===candidate.runtime&&previous.definition===candidate.definition&&previous.actions===candidate.actions&&previous.epoch===candidate.epoch&&previous.paused===candidate.paused&&previous.busy===candidate.busy?previous:Object.freeze(candidate);
        this.safetyViews.set(deviceId, next); this.safetyWorkspaceStamps.set(deviceId, stamp); return next;
    }
    /** Read-only core dry run: a rejected candidate is still useful, but is never committed. */
    getSafetyPreview(deviceId: string, action: SafetyAction, expectedEpoch: string): SafetyActionPreview {
        const reject = (reasonCode: string, error: string): SafetyActionPreview => ({ result: { status: 'REJECTED', success: false, allowed: false, reasonCode, error }, unavailableReason: error });
        if (expectedEpoch !== this.getSafetyEpoch()) return reject('STALE_OPERATION', '会话或操作视角已改变，请重新选择预演。');
        if (!this.session || this.session.isDestroyed() || !this.getSafetyView().enabled) return reject('FIVE_PREVENTION_DISABLED', '当前会话未启用五防。');
        if (!this.getSafetyView().deviceIds.includes(deviceId)) return reject('SAFETY_DEVICE_SCOPE', '当前教学柜不在课程操作范围。');
        const comparable = (value: SafetyAction) => Object.keys(value).filter(key => key !== 'commandId' && key !== 'timestamp').sort().map(key => [key, Reflect.get(value, key)]);
        const key = JSON.stringify(comparable(action));
        if (!this.getSafetyActionOptions(deviceId).some(option => JSON.stringify(comparable(option.action)) === key)) return reject('STALE_SAFETY_OPTION', '操作目标或参数已失效，请重新选择预演。');
        try { return shareReadonly(undefined, this.session.getSafetyPreview(action)); }
        catch (error) { return reject('SAFETY_PREVIEW_ERROR', error instanceof Error ? error.message : '五防预演失败。'); }
    }
    /** Formal commands retain session/epoch, device lease and core submission checks. */
    dispatchSafetyAction(deviceId: string, action: SafetyAction, expectedEpoch: string): CoreActionResult {
        const reject = (reasonCode: string, error: string): CoreActionResult => ({ status: 'REJECTED', success: false, allowed: false, reasonCode, error });
        if (expectedEpoch !== this.getSafetyEpoch()) return reject('STALE_OPERATION', '会话或操作视角已改变，请重新选择操作。');
        if (!this.session || !this.getSafetyView().enabled) return reject('FIVE_PREVENTION_DISABLED', '当前会话未启用五防。');
        if (this.isPaused()) return reject('SESSION_PAUSED', '会话已暂停，请先继续。');
        const definition = this.getSafetyDefinition(), device = definition?.devices.find(item => item.id === deviceId);
        if (!device || !this.getSafetyView().deviceIds.includes(deviceId)) return reject('SAFETY_DEVICE_SCOPE', '当前教学柜不在课程操作范围。');
        // The scoped option carries authoritative target/work/ticket IDs; stale authorizations are not reconstructed in React.
        const bare = { ...action }; delete bare.commandId; delete bare.timestamp;
        const comparable = (value: SafetyAction) => Object.keys(value).sort().map(key => [key, Reflect.get(value, key)]);
        const key = JSON.stringify(comparable(bare));
        if (!this.getSafetyActionOptions(deviceId).some(option => JSON.stringify(comparable(option.action)) === key)) return reject('STALE_SAFETY_OPTION', '操作目标或参数已失效，请刷新当前教学柜。');
        for (const id of [deviceId, device.mainSwitchId]) if (deviceOperations.getSnapshot(id).busy && !deviceOperations.isOwnedCommit(id)) return reject('DEVICE_BUSY', '相关设备已有操作进行中，请等待完成或取消。');
        if(action.type==='VOLTAGE_TOOL_CANCEL')clearInspectionFocus();
        const token = deviceOperations.begin(deviceId, action.type);
        if (!token) return reject('DEVICE_BUSY', '本教学柜已有操作进行中。');
        try {
            const publication=this.safetyPublication;
            // One synchronous core input may publish both mechanism and course
            // updates. Present its final state once, after all core bookkeeping;
            // asynchronous teaching tasks still publish independently when due.
            const result = this.withCoalescedNotifications(()=>deviceOperations.commit(token, () => this.session!.dispatchAction({ ...action, commandId: `safety-ui-${this.operationEpoch}-${++this.commandSequence}` })));
            deviceOperations.finish(token, result.success ? 'COMPLETED' : 'REJECTED');
            if(publication===this.safetyPublication)this.notifyListeners();
            return result;
        } catch (error) {
            deviceOperations.finish(token, 'REJECTED');
            return reject('SAFETY_DISPATCH_ERROR', error instanceof Error ? error.message : '五防操作提交失败。');
        }
    }
    getDeviceSymptoms(deviceId: string) { return this.runner?.getDeviceSymptoms(deviceId) ?? []; }
    getMode() { return this.mode; }
    getSimTime() { return this.session?.clock.now() ?? 0; }
    getOperationEpoch(): number { return this.operationEpoch; }
    interruptPendingActions(): void {
        clearInspectionFocus();
        deviceOperations.cancelPending();
        this.operationEpoch++;
        // 灯检是瞬时按住动作；失焦、切柜或暂停意味着手指已离开。
        for (const [deviceId, cabinet] of Object.entries(this.getState().cabinets ?? {})) {
            if (cabinet.indicatorTest) this.dispatchInternal({ type: 'CABINET_CONTROL', deviceId,
                payload: { operation: 'INDICATOR_TEST', value: false } }, 'SCRIPT', true);
        }
        this.notifyListeners(); // Publish the new epoch even when cancelling changed no electrical facts.
    }
    getCabinet(deviceId: string): CabinetState {
        const cabinet=cabinetFor(this.getReadonlyState(), deviceId);
        return Object.isFrozen(cabinet)?cabinet:shareReadonly(undefined,cabinet);
    }
    cabinetControl(deviceId: string, operation: CabinetOperation, args: Omit<CabinetControlAction['payload'], 'operation'> = {}): FrontendActionResult {
        return this.dispatch({ type: 'CABINET_CONTROL', deviceId, payload: { ...args, operation } });
    }
    getDeviceProfile(deviceId: string) {
        const device = this.topology?.devices.find(d => d.id === deviceId);
        return this.deviceProfiles && device
            ? resolveEffectiveDeviceProfile(this.deviceProfiles, device)
            : undefined;
    }
    getCoreHistory(deviceId?: string) { return (this.runner?.getOperationLog() ?? []).filter(e => !deviceId || ('breakerId' in e.action ? e.action.breakerId : 'deviceId' in e.action ? e.action.deviceId : '') === deviceId); }
    getCurrentScenarioId(): string | null {
        return this.currentScenarioId;
    }

    /**
     * 订阅状态变化
     */
    subscribe(listener: StateListener): () => void {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    private notifyListeners(): void {
        if(this.notificationDepth){this.notificationPending=true;return;}
        this.safetyPublication++;
        const state = this.getReadonlyState();
        this.listeners.forEach((l) => l(state));
    }

    private withCoalescedNotifications<T>(operation:()=>T):T {
        this.notificationDepth++;
        try{return operation();}finally{
            this.notificationDepth--;
            if(!this.notificationDepth&&this.notificationPending){this.notificationPending=false;this.notifyListeners();}
        }
    }

    /**
     * 获取可用场景列表
     */
    getAvailableScenarios(): ScenarioCatalogEntry[] {
        return structuredClone(this.configProvider?.catalog.scenarios ?? []);
    }

    /** 教员事件统一入口：走活动运行时的内核执行管线（SYSTEM 操作者） */
    private executeInternal(action: Action): void {
        const sim = this.active();
        if (!sim || this.mode === 'exam' || this.session?.clock.isPaused()) return;
        if (sim instanceof ScenarioRunner) {
            sim.executeAction(action, 'SYSTEM');
        } else {
            sim.executeAction(action);
        }
    }

    /**
     * 模拟市电失压事件（教员操作）
     */
    simulateUtilityLoss(utility: 'A' | 'B' | 'BOTH'): void {
        const sourceChange: Action = {
            type: 'SOURCE_CHANGE',
            payload: {
                utilityA_ok: utility === 'A' || utility === 'BOTH' ? false : undefined,
                utilityB_ok: utility === 'B' || utility === 'BOTH' ? false : undefined
            }
        };

        this.executeInternal(sourceChange);
        this.notifyListeners();
    }

    /**
     * 模拟油机启动（教员操作）
     * 就绪延时优先取场景参数 gen_start_delay_ms，与场景事件口径一致
     */
    simulateGeneratorStart(): void {
        if (!this.runner || this.mode === 'exam' || this.isPaused()) return;
        const result = this.runner.startGenerator();
        if (result.success) this.notifyListeners();
    }

    /** Learner request uses the declared course policy; no instructor event or timing override. */
    requestCourseGeneratorStart(): CoreActionResult {
        if(!this.runner || !this.scenario?.course?.steps.some(step=>step.instructions.some(instruction=>instruction.input?.kind==='START_GENERATOR')))
            return {success:false,allowed:false,status:'REJECTED',reasonCode:'GENERATOR_NOT_DECLARED',error:'本课程未声明发电机启动操作'};
        if(this.isPaused())return {success:false,allowed:false,status:'REJECTED',reasonCode:'SESSION_PAUSED',error:'会话已暂停，请先继续'};
        return this.runner.dispatchInput({kind:'START_GENERATOR'},'TRAINEE');
    }

    /**
     * 模拟市电恢复事件（教员操作；恢复是外部事实，由此进入状态，
     * 并发冲突由内核冲突检测以告警形式呈现）
     */
    simulateUtilityRestore(utility: 'A' | 'B' | 'BOTH'): void {
        if (this.mode === 'exam' || this.isPaused()) return;
        if (this.runner && utility === 'BOTH' && this.currentScenarioId?.startsWith('S3_')) {
            this.runner.trigger('GRID_RESTORED');
            this.notifyListeners();
            return;
        }
        const sourceChange: Action = {
            type: 'SOURCE_CHANGE',
            payload: {
                utilityA_ok: utility === 'A' || utility === 'BOTH' ? true : undefined,
                utilityB_ok: utility === 'B' || utility === 'BOTH' ? true : undefined
            }
        };

        this.executeInternal(sourceChange);
        this.notifyListeners();
    }

    pause(): void { this.interruptPendingActions(); this.session?.pause(); this.notifyListeners(); }
    resume(): void { this.session?.resume(); this.notifyListeners(); }
    isPaused(): boolean { return this.runner?.isPaused() ?? this.session?.clock.isPaused() ?? false; }
    isComplete(): boolean { return this.runner?.isComplete() ?? false; }
    getScore(): number { return this.runner?.getAssessmentResult().score ?? 100; }
    getServices() { return this.runner?.services?.getViews() ?? []; }
    serviceOperation(serviceId: string, operation: 'confirm' | 'restart') {
        if (!this.runner || this.isPaused()) return { success: false, message: '请先继续会话' };
        const result = operation === 'confirm'
            ? this.runner.dispatchInput({ kind: 'SERVICE_CONFIRM', serviceId })
            : this.runner.dispatchInput({ kind: 'SERVICE_RESTART', serviceId });
        this.notifyListeners(); return result;
    }
    getChecks() {
        const procedure = this.runner?.procedure;
        return procedure?.getSteps().map(step => ({ ...step, valid: procedure.isEvidenceValid(step.id), evidenceState: procedure.getEvidenceStatus(step.id).state, invalidationReason: procedure.getEvidenceStatus(step.id).reason })) ?? [];
    }
    getCourseView() {
        this.courseView = shareReadonly(this.courseView, this.runner?.getCourseView() ?? null);
        return this.courseView;
    }
    courseControl(control: 'PLAY' | 'PAUSE' | 'ADVANCE' | 'SET_DELAY', delayMs?: number): void {
        if (!this.runner || (control==='PAUSE' && !this.runner.course)) return;
        const result = control === 'SET_DELAY'
            ? this.runner.dispatchInput({ kind: 'COURSE_CONTROL', control, delayMs: delayMs ?? 500 })
            : this.runner.dispatchInput({ kind: 'COURSE_CONTROL', control });
        this.notifyListeners();
        if (!result.success) throw new Error(result.error ?? '课程控制被拒绝');
    }
    submitCheck(id: string) {
        if (this.isPaused()) return { accepted: false, message: '会话已暂停，请先继续' };
        const result = this.runner?.submitCheck(id) ?? { accepted: false, message: '无活动会话' };
        this.notifyListeners();
        return result;
    }
    exportSession() {
        if (!this.runner) throw new Error('无活动会话');
        return { scenarioId: this.currentScenarioId, mode: this.mode, snapshot: this.runner.exportSession() };
    }
    restoreSession(saved: { scenarioId: string | null; mode: string; snapshot: SessionSnapshot }): void {
        if (!saved?.snapshot || !Number.isFinite(saved.snapshot.simNow) || saved.snapshot.simNow < 0)
            throw new Error('存档缺少有效仿真时间');
        if (saved.scenarioId !== this.currentScenarioId || saved.mode !== this.mode || !this.scenario || !this.topology || !this.rules)
            throw new Error('存档场景或模式与当前会话不一致');
        const candidate = new TrainingSession({ topology: this.topology, rules: this.rules, scenario: this.scenario,
            clock: new SessionClock(saved.snapshot.simNow),
            teachingMeasurements:this.teachingDefinitions,caseMaterials:this.caseMaterials,
            mode: this.mode, deviceProfiles: this.deviceProfiles ?? undefined, serviceMap: serviceMapForDiagnosticScenario(this.scenario,this.serviceMap as Parameters<typeof serviceMapForDiagnosticScenario>[1],this.topology),
            fivePrevention: this.scenario?.fivePrevention?.enabled ? this.fivePrevention : undefined,
            diagnostics: this.scenario?.diagnostics?.enabled ? this.diagnostics : undefined,
            onStateChange: () => { if (this.session === candidate) this.notifyListeners(); } });
        try { candidate.runner.restoreSession(saved.snapshot); candidate.pause(); }
        catch (error) { candidate.destroy(); throw error; }
        this.operationEpoch++;
        this.session?.destroy();
        this.session = candidate;
        this.runner = candidate.runner;
        deviceOperations.releaseSessionLeases();
        this.interruptPendingActions();
        this.notifyListeners();
    }
    compareRecordedSession() {
        if (!this.configProvider || !this.currentScenarioId || !this.runner) throw new Error('无活动会话');
        const snapshot = this.runner.exportSession();
        return new ReplayEngine(this.configProvider).compareWithRecordedSession(
            replayInputFromSnapshot(this.currentScenarioId, snapshot),
        );
    }
    getLoadCatalog() { return this.configProvider?.loadCatalog ?? null; }
    getPowerFlowView() {
        return this.active()?.getPowerFlowView() ?? null;
    }
    getAuditReport() {
        if(!this.isAssessmentFeedbackVisible())throw new Error('考核进行中不可导出含引擎真值的审查档');
        return {...this.buildAuditReport(),purpose:'FULL_AUDIT_ARCHIVE',containsEngineTruth:true};
    }
    getReport() {
        const audit=this.buildAuditReport();
        const snapshot=audit.snapshot;
        const visible=this.isAssessmentFeedbackVisible();
        return {scenarioId:audit.scenarioId,complete:audit.complete,
            assessment:visible?audit.assessment:undefined,objectives:visible?audit.objectives:[],checks:audit.checks,services:audit.services,
            safety:audit.safety,deviceEvidence:audit.deviceEvidence,
            operations:audit.operations.filter(operation=>!['FAULT_INJECT','FAULT_CLEAR','SAFETY_FAULT_INJECT','SAFETY_FAULT_CLEAR'].includes(operation.action.type)).map(operation=>{const result={...operation};delete result.stateSnapshot;delete result.changes;return result;}),
            ...(snapshot?learnerDiagnosticJournal(snapshot,visible):{purpose:'LEARNER_SUMMARY' as const,containsEngineTruth:false,mode:audit.mode,timeline:[]})};
    }
    private buildAuditReport() {
        const operations = this.runner?.getOperationLog() ?? [];
        const safety = projectSafetyReport(this.getSafetyView(), this.getSafetyDefinition(), operations, this.mode !== 'exam' || this.isComplete());
        return { ...this.exportSession(), complete: this.isComplete(), assessment: this.runner?.getAssessmentResult(),
            objectives: this.getObjectiveResults(),
            deviceEvidence: { scope: 'teaching-simulation', profilePackageVersion: this.deviceProfiles?.version,
                devices: this.topology?.devices.map(device => deviceEvidenceReport(device.id, this.getDeviceProfile(device.id))) ?? [] },
            safety, operations, services: this.getServices(), checks: this.getChecks() };
    }

    /**
     * 预检查操作是否被规则允许 (不执行)
     * 用于 UI 按钮的禁用状态预判断（与实际执行同一规则引擎）
     */
    checkActionAllowed(action: { type: string; deviceId: string; payload?: Record<string, unknown> }): {
        allowed: boolean;
        ruleId?: string;
        message?: string;
    } {
        if (this.isPaused()) return { allowed: false, message: '会话已暂停，请先继续' };
        const sim = this.active();
        if (!sim) {
            return { allowed: false, message: '仿真引擎未初始化' };
        }

        const adapted = toCoreAction(action);
        if (!adapted.ok) return { allowed: false, message: adapted.message };
        const coreAction = adapted.action;

        if (sim instanceof ScenarioRunner) {
            return sim.checkRules(coreAction);
        }
        return (sim as BrowserSimulation).checkRules(coreAction);
    }
}

// ============ 单例导出 ============
let bridgeInstance: SimBridge | null = null;

export const getSimBridge = (): SimBridge => {
    if (!bridgeInstance) {
        bridgeInstance = new SimBridge();
    }
    return bridgeInstance;
};

export const initSimBridge = async (): Promise<SimBridge> => {
    const bridge = getSimBridge();
    await bridge.initialize();
    return bridge;
};
