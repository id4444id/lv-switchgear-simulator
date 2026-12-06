import type { Action, ActionResult, EnabledSafetyState, FivePreventionConfig, GlobalState, SafetyAction, SafetyActionOption, SafetyEvaluationContext, SafetyRuntimeView, ScenarioFivePrevention, TopologyConfig, SafetyIncident } from '../types';
import { SafetyTopology } from './SafetyTopology';
import { FivePreventionEngine } from './FivePreventionEngine';
import { VoltageTestEngine, validVoltageEvidence } from './VoltageTestEngine';
import type { SafetyConditionKind } from '../types/CourseStep';
import { OperationPermitEngine } from './OperationPermitEngine';
import { planSafetyFault } from './SafetyFaultEngine';
import { planEarthingHandle } from '../models/EarthingDevice';
import { DeviceModelManager } from '../models/DeviceModelManager';
import { planPortableEarth } from '../models/PortableEarth';
import { planCompartment } from '../models/Compartment';
import { requireSafetyKeys, isolationCloseInterlock } from '../models/IsolationInterlocks';
import { safetyRequire } from './safetyErrors';
import { isSafetyAction, validateSafetyActionShape } from '../types/safetyActions';
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export class SafetyRuntime {
    readonly topology: SafetyTopology;
    readonly kernel: FivePreventionEngine;
    readonly permits: OperationPermitEngine;
    private readonly voltage: VoltageTestEngine;
    private readonly models:DeviceModelManager;
    private readonly parallelConflicts: Array<{sources:string[]}>;
    constructor(topology: TopologyConfig, readonly definition: FivePreventionConfig, readonly scope: Extract<ScenarioFivePrevention, {
        enabled: true;
    }>,models?:DeviceModelManager) {
        this.models=models??new DeviceModelManager();this.models.initSafetyModels(definition);
        this.topology = new SafetyTopology(topology, definition);
        this.kernel = new FivePreventionEngine(topology, definition, scope);
        this.voltage = new VoltageTestEngine(definition);
        this.permits = new OperationPermitEngine(definition, scope);
        this.sourceDefinitions = topology.sources ?? [];
        this.parallelConflicts=[...(topology.conflictRules??[]),...(definition.sourceConflictRules??[])];
    }
    initialState(configDigest: string): EnabledSafetyState {
        const initial = copy(this.scope.initialState);
        for(const tool of Object.values(initial.voltageTools)) { tool.conditionRevision ??= tool.revision; tool.inspectionSequence ??= 0; }
        const state:EnabledSafetyState = { ...initial, enabled: true, definitionVersion: this.definition.version, configDigest,
            regions: Object.fromEntries(this.scope.regionIds.map(id => [id, { revision: 0 }])), observations: {}, voltageTests: {}, verifications: {}, permits: {}, faults: {}, incidents: [], pendingTasks: [] };
        for(const fault of this.scope.initialFaults ?? []) planSafetyFault({type:'SAFETY_FAULT_INJECT',faultId:fault.id,targetId:fault.targetId,faultKind:fault.kind},state,this.definition,{simNow:0,operator:'SYSTEM',actorId:'system',mode:'practice',configDigest,inputKind:'DEVICE_FAULT'});
        return state;
    }
    view(state: GlobalState, context?: SafetyEvaluationContext): SafetyRuntimeView {
        const topology=this.topology.project(state);
        const projected=copy(state.safety ?? {enabled:false as const});
        if(projected.enabled)for(const tool of Object.values(projected.voltageTools)) {
            const record=Object.values(projected.voltageTests).filter(record=>record.toolId===tool.id).sort((a,b)=>b.inspectionSequence-a.inspectionSequence)[0];
            tool.presentationStatus=tool.retiredAt!==undefined || tool.condition!=='SERVICEABLE'?'FAULTED':projected.pendingTasks.some(task=>task.kind==='VOLTAGE_TEST'&&task.targetId===tool.id)?'TESTING':tool.ownerId?'SELECTED':record?.cancelledAt!==undefined?'CANCELLED':context&&record&&validVoltageEvidence(this.definition,{...projected,voltageTests:{[record.id]:record}},record.regionId,context)&&record.status==='VALID'?'COMPLETE':'UNSELECTED';
        }
        return { enabled: true, deviceIds: [...this.scope.deviceIds], regionIds: [...this.scope.regionIds], state: projected, topology:{...topology,regions:Object.fromEntries(this.scope.regionIds.map(id=>[id,topology.regions[id]]))} };
    }
    assertScope(action: Action): void {
        const deviceId = this.permits.target(action);
        if (deviceId)
            safetyRequire(this.scope.deviceIds.includes(deviceId), 'SAFETY_DEVICE_OUT_OF_SCOPE', '该设备未被当前课程启用。');
        if ('regionId' in action)
            safetyRequire(this.scope.regionIds.includes(action.regionId), 'SAFETY_REGION_OUT_OF_SCOPE', '该区域未被当前课程启用。');
        if ('pointId' in action)
            safetyRequire(this.definition.voltageTestPoints.some(point => point.id === action.pointId && this.scope.regionIds.includes(point.regionId)), 'SAFETY_POINT_OUT_OF_SCOPE', '验电点不属于当前课程。');
        if ('earthingPointId' in action)
            safetyRequire(this.definition.earthingPoints.some(point => point.id === action.earthingPointId && this.scope.regionIds.includes(point.regionId)), 'SAFETY_POINT_OUT_OF_SCOPE', '接地点不属于当前课程。');
        if (action.type === 'SAFETY_FAULT_INJECT') {
            const point = this.definition.voltageTestPoints.find(point => point.id === action.targetId);
            if (point)
                safetyRequire(this.scope.regionIds.includes(point.regionId), 'SAFETY_POINT_OUT_OF_SCOPE', '故障观测点未被当前课程启用。');
        }
    }
    plan(action: SafetyAction, current: GlobalState, context: SafetyEvaluationContext, completingTaskId?: string): GlobalState {
        validateSafetyActionShape(action);
        this.assertScope(action);
        const candidate = copy(current), safety = candidate.safety;
        safetyRequire(safety?.enabled, 'SAFETY_STATE_MISSING', '五防运行状态缺失。');
        if(action.type === 'VOLTAGE_TOOL_REPLACE') {
            safetyRequire(context.operator === 'TRAINEE' || context.operator === 'SCRIPT' && context.mode === 'demo', 'TOOL_REPLACEMENT_ROLE', '当前角色不可执行学员工具更换。');
            safetyRequire(this.scope.permitMode === 'FREE' || !!this.permits.check(action, safety, context), 'OPERATION_PERMIT_REQUIRED', '工具更换缺少当前区域有效操作授权。');
            const region = this.definition.regions.find(item => item.id === action.regionId);
            safetyRequire(region && region.isolationDeviceIds.every(id => safety.isolationDevices[id]?.position === 'OPEN' && safety.isolationDevices[id]?.auxiliaryPosition === 'OPEN'), 'TOOL_REPLACEMENT_ISOLATION', '更换前须确认全部隔离装置分位。');
        }
        const targetId = 'toolId' in action ? action.toolId : 'earthingDeviceId' in action ? action.earthingDeviceId : 'compartmentId' in action ? action.compartmentId : undefined;
        const pending = safety.pendingTasks.find(task => task.id === completingTaskId);
        if (completingTaskId) {
            safetyRequire(pending && JSON.stringify(pending.action) === JSON.stringify(action) && pending.actorId === context.actorId && pending.operator === context.operator, 'SAFETY_TASK_MISMATCH', '安全任务与待完成动作不匹配。');
            safetyRequire(Object.entries(pending.dependencyRevisions).every(([id, revision]) => safety.regions[id]?.revision === revision)
                && (pending.toolRevision === undefined || ('toolId' in action && safety.voltageTools[action.toolId]?.conditionRevision === pending.toolRevision && safety.voltageTools[action.toolId]?.inspectionSequence === pending.inspectionSequence)), 'SAFETY_TASK_DEPENDENCY_CHANGED', '任务执行期间安全边界或工具版本变化，必须重新检查。');
            safety.pendingTasks = safety.pendingTasks.filter(task => task.id !== completingTaskId);
        }
        else if (targetId && action.type !== 'EARTHING_ABORT' && action.type !== 'VOLTAGE_TOOL_CANCEL')
            safetyRequire(!safety.pendingTasks.some(task => task.targetId === targetId), 'SAFETY_DEVICE_BUSY', '工具或机构仍在执行前一动作。');
        if ('faultId' in action)
            planSafetyFault(action, safety, this.definition, context);
        else if ('isolationDeviceId' in action) {
            const definition = this.definition.isolationDevices.find(item => item.id === action.isolationDeviceId), fact = safety.isolationDevices[action.isolationDeviceId];
            safetyRequire(definition && fact, 'UNKNOWN_ISOLATION_DEVICE', '隔离设备定义或位置缺失。');
            requireSafetyKeys(definition.requiredKeyIds, definition.id, safety);
            if (action.type === 'ISOLATION_CLOSE')
                isolationCloseInterlock(definition, safety, this.definition);
            this.models.getSafetyIsolation(definition.id)!.plan(fact,action.type==='ISOLATION_CLOSE',current,context);
        }
        else if ('earthingDeviceId' in action) {
            const fact = safety.earthingDevices[action.earthingDeviceId],model=this.models.getSafetyEarthing(action.earthingDeviceId);
            safetyRequire(fact && model, 'UNKNOWN_EARTHING_DEVICE', '接地设备未配置。');
            if(['EARTHING_HANDLE_INSERT','EARTHING_HANDLE_REMOVE','EARTHING_ABORT'].includes(action.type)) {
              planEarthingHandle(fact,action.type==='EARTHING_HANDLE_INSERT'?'INSERT':action.type==='EARTHING_HANDLE_REMOVE'?'REMOVE':'ABORT',context);
              if(action.type==='EARTHING_ABORT') safety.pendingTasks=safety.pendingTasks.filter(task=>task.targetId!==action.earthingDeviceId);
            }
            else if (pending) {
                if(model.definition.handleRequired) safetyRequire(fact.handle==='TURNING'&&fact.handleOwnerId===context.actorId,'EARTHING_HANDLE_IN_USE','到位提交的操作柄归属不匹配。');
                fact.position = action.type === 'EARTHING_CLOSE' ? 'CLOSED' : 'OPEN';
                fact.auxiliaryPosition = Object.values(safety.faults).some(fault=>fault.active&&fault.targetId===action.earthingDeviceId&&fault.kind==='POSITION_MISMATCH')?'UNKNOWN':fact.position;
                if(model.definition.handleRequired) fact.handle='INSERTED';
                delete fact.motion;
                fact.revision++;
            }
            else
                model.plan(fact, action.type === 'EARTHING_CLOSE',context);
        }
        else if ('kitId' in action) {
            const fact = safety.portableEarths[action.kitId];
            safetyRequire(fact, 'UNKNOWN_EARTH_KIT', '地线套件状态缺失。');
            planPortableEarth(action, fact, this.definition, context);
        }
        else if ('toolId' in action)
            this.voltage.plan(action, safety, this.topology.project(current), context);
        else if ('compartmentId' in action) {
            const fact = safety.compartments[action.compartmentId], definition = this.definition.compartments.find(item => item.id === action.compartmentId);
            safetyRequire(fact && definition, 'UNKNOWN_COMPARTMENT', '隔室状态缺失。');
            if (!['COMPARTMENT_ENTER', 'COMPARTMENT_EXIT', 'COMPARTMENT_CLOSE'].includes(action.type))
                requireSafetyKeys(definition.requiredKeyIds, definition.doorId, safety);
            if (pending && (action.type === 'COMPARTMENT_OPEN' || action.type === 'COMPARTMENT_CLOSE')) {
                fact.door = action.type === 'COMPARTMENT_OPEN' ? 'OPEN' : 'CLOSED';
                fact.revision++;
            }
            else
                planCompartment(action, fact, context);
        }
        else if (action.type === 'VERIFY_DEVICE') {
            safetyRequire(this.scope.deviceIds.includes(action.deviceId), 'UNKNOWN_SAFETY_DEVICE', '待核对设备不属于当前课程。');
            const id = `verify:${context.actorId}:${action.deviceId}`;
            safety.verifications[id] = { id, actorId: context.actorId, deviceId: action.deviceId, verifiedAt: context.simNow, configDigest: context.configDigest };
            for (const record of Object.values(safety.verifications))
                if (record.actorId === context.actorId && record.deviceId !== action.deviceId)
                    record.invalidatedAt = context.simNow;
            // 换目标后旧授权作废，重新选回设备不会复活已失效授权。
            for (const permit of Object.values(safety.permits))
                if (permit.actorId === context.actorId && permit.deviceId !== action.deviceId)
                    permit.invalidatedReason = 'VERIFICATION_TARGET_CHANGED';
        }
        else if (action.type === 'AUTHORIZE_OPERATION')
            this.permits.authorize(action, safety, context);
        else if ('keyId' in action)
            this.planKey(action, candidate, context);
        else if (action.type === 'KEY_EXCHANGE') {
            const exchange = this.definition.keyExchanges.find(item => item.id === action.exchangeId);
            safetyRequire(exchange && exchange.requiredKeyIds.every(id => safety.keys[id]?.location === exchange.id && safety.keys[id]?.position === 'LOCKED' && !safety.keys[id]?.lost), 'KEY_EXCHANGE_CONDITION', '钥匙交换箱条件未满足。');
            for (const id of exchange.releasedKeyIds) {
                const key = safety.keys[id];
                safetyRequire(key && !key.lost && key.location === exchange.id, 'KEY_NOT_IN_EXCHANGE', '待释放钥匙不在交换箱或已遗失。');
                key.position = 'RELEASED';
                key.location = `ACTOR:${context.actorId}`;
                key.revision++;
            }
        }
        if (!pending && targetId) {
            const delay = action.type === 'VOLTAGE_TEST' ? this.definition.voltageTools.find(tool => tool.id === action.toolId)?.testDurationMs ?? 0
                : 'earthingDeviceId' in action && (action.type==='EARTHING_OPEN'||action.type==='EARTHING_CLOSE') ? this.definition.earthingDevices.find(device => device.id === action.earthingDeviceId)?.motionMs ?? 0
                    : 'compartmentId' in action && ['COMPARTMENT_OPEN', 'COMPARTMENT_CLOSE'].includes(action.type) ? this.definition.compartments.find(device => device.id === action.compartmentId)?.motionMs ?? 0 : 0;
            if (delay > 0 && (action.type === 'VOLTAGE_TEST' || 'earthingDeviceId' in action || ('compartmentId' in action && (action.type === 'COMPARTMENT_OPEN' || action.type === 'COMPARTMENT_CLOSE')))) {
                // 完成前不产生验电采样；机构只进入运动态，不能把动画准备当作到位。
                const prepared = action.type === 'VOLTAGE_TEST' ? copy(current) : candidate;
                const preparedSafety = prepared.safety;
                safetyRequire(preparedSafety?.enabled, 'SAFETY_STATE_MISSING', '安全域缺失。');
                if ('earthingDeviceId' in action) {
                    const fact = preparedSafety.earthingDevices[action.earthingDeviceId];
                    fact.position = 'MOVING';
                    fact.auxiliaryPosition = 'UNKNOWN';
                    fact.motion = action.type === 'EARTHING_CLOSE' ? 'CLOSING' : 'OPENING';
                    if(this.models.getSafetyEarthing(action.earthingDeviceId)?.definition.handleRequired) fact.handle='TURNING';
                }
                else if ('compartmentId' in action)
                    preparedSafety.compartments[action.compartmentId].door = 'MOVING';
                const causeId = context.inputEventId ?? `input:${context.simNow}:${action.type}`;
                const regions = action.type === 'VOLTAGE_TEST' ? [this.definition.voltageTestPoints.find(point => point.id === action.pointId)!.regionId]
                    : 'earthingDeviceId' in action ? this.definition.earthingDevices.find(device => device.id === action.earthingDeviceId)!.regionIds
                        : this.definition.compartments.find(device => 'compartmentId' in action && device.id === action.compartmentId)!.accessibleRegionIds;
                preparedSafety.pendingTasks.push({ id: `task:${causeId}:${targetId}`, kind: action.type === 'VOLTAGE_TEST' ? 'VOLTAGE_TEST' : 'earthingDeviceId' in action ? 'EARTHING_MOTION' : 'DOOR_MOTION', targetId, remainingMs: delay, causeId, action: copy(action), actorId: context.actorId, operator: context.operator,
                    dependencyRevisions: Object.fromEntries(regions.map(id => [id, preparedSafety.regions[id].revision])), ...(action.type === 'VOLTAGE_TEST' ? { toolRevision: preparedSafety.voltageTools[action.toolId].conditionRevision, inspectionSequence: preparedSafety.voltageTools[action.toolId].inspectionSequence } : {}) });
                return prepared;
            }
        }
        return candidate;
    }
    private planKey(action: Extract<SafetyAction, {
        keyId: string;
    }>, state: GlobalState, context: SafetyEvaluationContext): void {
        const safety = state.safety;
        safetyRequire(safety?.enabled, 'SAFETY_STATE_MISSING', '五防运行状态缺失。');
        const definition = this.definition.keys.find(item => item.id === action.keyId), key = safety.keys[action.keyId];
        safetyRequire(definition && key && !key.lost && key.position !== 'UNKNOWN', 'SAFETY_KEY_UNAVAILABLE', '钥匙未知、遗失或不可用。');
        safetyRequire(definition.lockIds.includes(action.lockId), 'SAFETY_KEY_WRONG_LOCK', '钥匙不适用于该锁位。');
        const before = JSON.stringify(key), owner = `ACTOR:${context.actorId}`;
        if (action.type === 'SAFETY_KEY_INSERT') {
            safetyRequire(key.location === owner || key.location === 'OPERATOR', 'SAFETY_KEY_NOT_HELD', '操作者未持有此钥匙。');
            key.location = action.lockId;
        }
        else {
            safetyRequire(key.location === action.lockId, 'SAFETY_KEY_NOT_INSERTED', '钥匙未插入指定锁位。');
            if (action.type === 'SAFETY_KEY_REMOVE' || (action.type === 'SAFETY_KEY_TURN' && action.target === 'RELEASED')) {
                const compartment = this.definition.compartments.find(item => item.doorId === action.lockId);
                if (compartment)
                    safetyRequire(safety.compartments[compartment.id]?.door === 'CLOSED' && safety.compartments[compartment.id]?.locked === true && !safety.compartments[compartment.id]?.occupantIds.length, 'COMPARTMENT_KEY_TRAPPED', '隔室须人员退出、关门并锁闭后才能释放门钥匙。');
                const exchange = this.definition.keyExchanges.find(item => item.id === action.lockId && item.requiredKeyIds.includes(action.keyId));
                if (exchange)
                    safetyRequire(exchange.releasedKeyIds.every(id => safety.keys[id]?.location === exchange.id && safety.keys[id]?.position === 'LOCKED'), 'EXCHANGE_KEY_TRAPPED', '下游钥匙未全部返箱锁定，上游钥匙不能释放。');
            }
            if (action.type === 'SAFETY_KEY_REMOVE') {
                safetyRequire(key.position === 'RELEASED', 'SAFETY_KEY_TRAPPED', '钥匙尚未释放。');
                key.location = owner;
            }
            else if (action.type === 'SAFETY_KEY_TURN') {
                if (action.target === 'RELEASED')
                    for (const dependency of definition.releaseDependencies) {
                        const target = safety.isolationDevices[dependency.targetId] ?? safety.earthingDevices[dependency.targetId] ?? safety.compartments[dependency.targetId] ?? state.breakers[dependency.targetId] ?? state.switches[dependency.targetId];
                        safetyRequire(target && (target as unknown as Record<string, unknown>)[dependency.field] === dependency.equals, 'SAFETY_KEY_RELEASE_CONDITION', '钥匙释放依赖未满足。');
                    }
                safetyRequire(!Object.values(safety.faults).some(fault => fault.active && fault.kind === 'LOCK_JAM' && fault.targetId === action.lockId), 'SAFETY_LOCK_JAM', '锁具卡阻。');
                key.position = action.target;
            }
        }
        if (before !== JSON.stringify(key))
            key.revision++;
    }
    validateLegacyCapabilities(action:Action,state:GlobalState,context:SafetyEvaluationContext):void {
        if(context.inputKind!=='CONTROLLABLE_COMMAND') return;
        const id='breakerId'in action?action.breakerId:'switchId'in action?action.switchId:undefined;
        const device=this.definition.devices.find(device=>device.mainSwitchId===id);
        if(!device) return;
        const profile=this.models.getSafetyProfile(device.id);safetyRequire(profile,'UNKNOWN_SAFETY_PROFILE','虚拟设备能力配置缺失。');
        const breaker=id?state.breakers[id]:undefined;
        if(['BREAKER_RACK_IN','BREAKER_RACK_OUT','RACK_IN','RACK_OUT'].includes(action.type)) {
            safetyRequire(profile.capabilities.rackable,'VIRTUAL_RACK_UNSUPPORTED','当前虚拟柜型没有手车抽架能力。');
            if(['BREAKER_RACK_IN','RACK_IN'].includes(action.type)&&state.safety?.enabled) for(const isolation of this.definition.isolationDevices.filter(isolation=>isolation.deviceId===device.id)) isolationCloseInterlock(isolation,state.safety,this.definition);
        }
        if(['BREAKER_CLOSE','CLOSE'].includes(action.type)&&breaker?.pos==='TEST') {
            safetyRequire(profile.capabilities.closeAtTest,'TEST_CLOSE_UNSUPPORTED','当前虚拟柜型不允许试验位本体合闸。');
            if(profile.capabilities.secondaryRequiredAtTest) safetyRequire(breaker.engagement?.secondary_control==='ENGAGED','TEST_SECONDARY_REQUIRED','试验位合闸须确认二次连接；缺失或断开不能按已接入处理。');
        }
        if(['BREAKER_OPEN','OPEN','SWITCH_OPEN'].includes(action.type)&&!profile.capabilities.mainCanBreakLoad) {
            const main=id?state.breakers[id]??state.switches[id]:undefined;
            safetyRequire(main?.contact==='OPEN','MAIN_BREAKING_UNSUPPORTED','当前主设备无负荷开断能力，不能按断路器分闸使用。');
        }
    }
    /** 只比较会改变危险边界的事实；单调revision防止“开—合—开”复活旧证据。 */
    finalize(action: Action, current: GlobalState, candidate: GlobalState, context: SafetyEvaluationContext, completingTaskId?: string): void {
        const safety = candidate.safety;
        if (!safety?.enabled || !current.safety?.enabled)
            return;
        // The accepted command already consumed its permit. plan() binds a
        // completion to that pending action/actor and rechecks its dependencies;
        // completion must not consume a ticket issued for a later operation.
        const before = this.topology.project(current), permitId = completingTaskId ? undefined : this.permits.check(action, current.safety, context);
        for (const regionId of this.scope.regionIds) {
            const view = before.regions[regionId];
            if (!view)
                continue;
            const changed = view.dependencyDeviceIds.some(id => JSON.stringify(this.boundaryFact(id, current)) !== JSON.stringify(this.boundaryFact(id, candidate)))
                || (view.dependencySourceIds ?? []).some(id => {
                    const source = this.sourceFact(id, current), next = this.sourceFact(id, candidate);
                    return JSON.stringify(source) !== JSON.stringify(next);
                }) || JSON.stringify(this.regionFaults(regionId,current))!==JSON.stringify(this.regionFaults(regionId,candidate));
            if (changed) {
                safety.regions[regionId].revision++;
                for (const record of Object.values(safety.voltageTests))
                    if (record.regionId === regionId)
                        record.status = 'STALE';
                for (const permit of Object.values(safety.permits))
                    if (regionId in permit.dependencyRevisions)
                        permit.invalidatedReason = 'DEPENDENCY_CHANGED';
            }
        }
        if (permitId && safety.permits[permitId])
            safety.permits[permitId].consumedByCommandId = action.commandId ?? `command:${context.simNow}:${permitId}`;
        const after = this.topology.project(candidate);
        for (const regionId of this.scope.regionIds) {
            const region = after.regions[regionId];
            if (!region)
                continue;
            const accesses = this.definition.compartments.filter(compartment => compartment.accessibleRegionIds.includes(regionId)).filter(compartment => { const fact = safety.compartments[compartment.id]; return fact && (fact.door === 'OPEN' || fact.door === 'UNKNOWN' || fact.occupantIds.length > 0); });
            const sources=region.reachableSources.map(path=>path.sourceId).sort(),allowed=this.definition.parallelPolicy?.allowedSourceCombinations?.some(combination=>JSON.stringify([...combination].sort())===JSON.stringify(sources));
            const parallel=sources.length>1&&(this.parallelConflicts.some(rule=>rule.sources.every(id=>sources.includes(id)))||!allowed);
            const kinds:SafetyIncident['kind'][] = region.voltage === 'DEAD' ? [] : [...(region.groundedBy.length ? ['LIVE_GROUND' as const] : []), ...(accesses.length ? ['LIVE_ACCESS' as const] : []),...(parallel?[region.reachableSources.some(path=>path.certainty==='POSSIBLE')?'UNKNOWN_BOUNDARY' as const:'SOURCE_PARALLEL' as const]:[])];
            for (const incident of safety.incidents.filter(incident => incident.regionId === regionId && incident.status === 'ACTIVE'))
                if (!kinds.includes(incident.kind)) {
                    incident.status = 'RESOLVED';
                    incident.resolvedAt = context.simNow;
                }
            for (const kind of kinds)
                if (!safety.incidents.some(incident => incident.regionId === regionId && incident.kind === kind && incident.status === 'ACTIVE')) {
                    const inputEventId = context.inputEventId ?? `input:${context.simNow}:${action.type}`;
                    safety.incidents.push({ id: `incident:${inputEventId}:${regionId}:${kind}`, inputEventId, kind, regionId, sourcePaths: copy(region.reachableSources), relatedIds: kind === 'LIVE_GROUND' ? [...region.groundedBy] :kind==='SOURCE_PARALLEL'||kind==='UNKNOWN_BOUNDARY'?sources: accesses.map(item => item.id), attribution: context.inputKind === 'EXTERNAL_FACT' ? 'EXTERNAL_SUPPLY' : context.inputKind === 'DEVICE_FAULT' ? 'DEVICE_FAULT' : 'USER_ACTION', detectedAt: context.simNow, status: 'ACTIVE' });
                }
        }
    }
    private boundaryFact(id: string, state: GlobalState): unknown {
        const breaker = state.breakers[id];
        if (breaker)
            return { contact: breaker.contact, pos: breaker.pos };
        const rotary = state.switches[id];
        if (rotary)
            return rotary.contact;
        const ats = state.ats[id];
        if (ats)
            return { contacts: ats.contacts, selectedSource: ats.selectedSource };
        return state.safety?.enabled ? state.safety.isolationDevices[id] : undefined;
    }
    private regionFaults(regionId:string,state:GlobalState):unknown {
        if(!state.safety?.enabled)return [];
        return Object.values(state.safety.faults).filter(fault=>this.definition.isolationDevices.some(device=>device.id===fault.targetId&&device.regionIds.includes(regionId))||this.definition.earthingDevices.some(device=>device.id===fault.targetId&&device.regionIds.includes(regionId))||this.definition.voltageTestPoints.some(point=>point.id===fault.targetId&&point.regionId===regionId)||this.definition.compartments.some(compartment=>(compartment.id===fault.targetId||compartment.doorId===fault.targetId)&&compartment.accessibleRegionIds.includes(regionId)));
    }
    private sourceFact(sourceId: string, state: GlobalState): unknown {
        // projector输出已携带完整源集合；事实差异仅用显式源配置对应的电源条件。
        const source = this.sourceDefinitions.find(item => item.id === sourceId);
        return source?.availability.kind === 'utility' ? state.sources[source.availability.field] : source?.availability.kind === 'generator' ? state.gen : true;
    }
    private sourceDefinitions: NonNullable<TopologyConfig['sources']> = [];
    setSourceDefinitions(sources: NonNullable<TopologyConfig['sources']>): void { this.sourceDefinitions = sources; }
    nextExpiry(state: GlobalState): {
        at: number;
        causeId?: string;
    } | undefined {
        const safety = state.safety;
        if (!safety?.enabled)
            return undefined;
        const deadlines = [...Object.values(safety.voltageTests).filter(record => record.status === 'VALID' && record.expiresAt !== undefined).map(record => ({ at: record.expiresAt!, causeId: record.inputEventId })),
            ...Object.values(safety.permits).filter(permit => !permit.consumedByCommandId && !permit.invalidatedReason).map(permit => ({ at: permit.expiresAt, causeId: permit.inputEventId }))];
        return deadlines.sort((a, b) => a.at - b.at)[0];
    }
    expire(current: GlobalState, now: number): {
        state: GlobalState;
        referenceIds: string[];
    } {
        const state = copy(current), safety = state.safety, referenceIds: string[] = [];
        if (!safety?.enabled)
            return { state, referenceIds };
        for (const record of Object.values(safety.voltageTests))
            if (record.status === 'VALID' && record.expiresAt !== undefined && record.expiresAt <= now) {
                record.status = 'STALE';
                referenceIds.push(record.id);
            }
        for (const permit of Object.values(safety.permits))
            if (!permit.consumedByCommandId && !permit.invalidatedReason && permit.expiresAt <= now) {
                permit.invalidatedReason = 'EXPIRED';
                referenceIds.push(permit.id);
            }
        return { state, referenceIds };
    }
    fields(kind: SafetyConditionKind, id: string, state: GlobalState, context: SafetyEvaluationContext): Record<string, unknown> | undefined {
        const safety = state.safety;
        if (!safety?.enabled)
            return undefined;
        if((kind==='region'||kind==='voltageTest')&&!this.scope.regionIds.includes(id)) return undefined;
        if((kind==='verification'||kind==='permit')&&!this.scope.deviceIds.includes(id)) return undefined;
        if (kind === 'region') {
            const region = this.topology.project(state).regions[id];
            return region ? { ...region, revision: safety.regions[id]?.revision, grounded: region.groundedBy.length > 0 } : undefined;
        }
        if (kind === 'voltageTest') {
            const record = Object.values(safety.voltageTests).filter(record => record.regionId === id && record.actorId === context.actorId).sort((a, b) => b.startedAt - a.startedAt || b.inspectionSequence - a.inspectionSequence)[0];
            return { ...(record ? copy(record) : {}), valid: validVoltageEvidence(this.definition, safety, id, context) };
        }
        if (kind === 'verification')
            return { verified: Object.values(safety.verifications).some(record => record.deviceId === id && record.actorId === context.actorId && record.configDigest === context.configDigest && record.invalidatedAt === undefined) };
        if (kind === 'permit')
            return { active: Object.values(safety.permits).some(permit => permit.deviceId === id && permit.actorId === context.actorId && permit.configDigest === context.configDigest && permit.expiresAt > context.simNow && !permit.consumedByCommandId && !permit.invalidatedReason && Object.entries(permit.dependencyRevisions).every(([regionId, revision]) => safety.regions[regionId]?.revision === revision)) };
        const fact = kind === 'isolation' ? safety.isolationDevices[id] : kind === 'earthing' ? safety.earthingDevices[id] : kind === 'compartment' ? safety.compartments[id] : kind === 'key' ? safety.keys[id] : kind === 'tool' ? safety.voltageTools[id] : safety.portableEarths[id];
        if (!fact)
            return undefined;
        if (kind === 'portableEarth' && 'conductors' in fact)
            return { ...copy(fact), ...Object.fromEntries(Object.entries(fact.conductors).map(([phase, connection]) => [phase, connection.state])), allDisconnected: Object.values(fact.conductors).every(connection => connection.state === 'DISCONNECTED') && fact.groundEnd === 'DISCONNECTED' };
        if (kind === 'key' && 'location' in fact)
            return { ...copy(fact), held: fact.location === `ACTOR:${context.actorId}` || fact.location === 'OPERATOR' };
        if ('occupantIds' in fact)
            return { ...copy(fact), occupancyCount: fact.occupantIds.length, inside: fact.occupantIds.includes(context.actorId) };
        return { ...copy(fact) };
    }
    options(deviceId: string | undefined, state: GlobalState, context: SafetyEvaluationContext, preview: (action: Action) => ActionResult): SafetyActionOption[] {
        if(deviceId&&!this.scope.deviceIds.includes(deviceId)) return [];
        const actions: Array<{
            label: string;
            action: SafetyAction;
        }> = [], add = (label: string, action: SafetyAction) => actions.push({ label, action });
        for (const device of this.definition.devices.filter(item => this.scope.deviceIds.includes(item.id) && (!deviceId || deviceId === item.id))) {
            add('核对设备身份', { type: 'VERIFY_DEVICE', deviceId: device.id });
            for (const ticket of this.definition.tickets.filter(item => this.scope.permitMode !== 'FREE' && item.id === this.scope.ticketId))
                for (const step of ticket.steps.filter(item => item.deviceId === device.id))
                    add(`取得授权：${step.label ?? step.id}`, { type: 'AUTHORIZE_OPERATION', deviceId: device.id, ticketId: ticket.id, stepId: step.id, permitId: `permit:${ticket.id}:${step.id}:${Object.keys(state.safety?.enabled ? state.safety.permits : {}).length + 1}` });
            for (const id of device.isolationDeviceIds) {
                add('隔离分闸', { type: 'ISOLATION_OPEN', isolationDeviceId: id });
                add('隔离合闸', { type: 'ISOLATION_CLOSE', isolationDeviceId: id });
            }
            for (const id of device.earthingDeviceIds) {
                if(this.definition.earthingDevices.find(earth=>earth.id===id)?.handleRequired) { add('插入地刀操作柄',{type:'EARTHING_HANDLE_INSERT',earthingDeviceId:id});add('收回地刀操作柄',{type:'EARTHING_HANDLE_REMOVE',earthingDeviceId:id});add('中断地刀操作',{type:'EARTHING_ABORT',earthingDeviceId:id}); }
                add('地刀分闸', { type: 'EARTHING_OPEN', earthingDeviceId: id });
                add('地刀合闸', { type: 'EARTHING_CLOSE', earthingDeviceId: id });
            }
            for (const id of device.compartmentIds)
                for (const [type, label] of [['COMPARTMENT_UNLOCK', '解锁隔室'], ['COMPARTMENT_OPEN', '打开隔室'], ['COMPARTMENT_ENTER', '人员进入'], ['COMPARTMENT_EXIT', '人员退出'], ['COMPARTMENT_CLOSE', '关闭隔室'], ['COMPARTMENT_LOCK', '锁闭隔室']] as const)
                    add(label, { type, compartmentId: id });
            for (const regionId of device.regionIds.filter(id => this.scope.regionIds.includes(id))) {
                for (const tool of this.definition.voltageTools.filter(tool => tool.voltageDomainIds.includes(this.definition.regions.find(item => item.id === regionId)!.voltageDomainId)&&this.definition.voltageTestPoints.some(point=>point.regionId===regionId&&point.phases.some(phase=>tool.requiredPhases.includes(phase))))) {
                    if(state.safety?.enabled) for(const failed of Object.values(state.safety.voltageTools).filter(item => item.id !== tool.id && item.retiredAt === undefined && (item.condition !== 'SERVICEABLE' || Object.values(state.safety!.enabled ? state.safety!.faults : {}).some(fault => fault.active && fault.targetId === item.id && fault.kind === 'VOLTAGE_TOOL_FAILURE'))))
                        add(`停用 ${failed.id} 并更换为 ${tool.label}`, {type:'VOLTAGE_TOOL_REPLACE',toolId:failed.id,replacementToolId:tool.id,regionId});
                    add('验电前工具检查', { type: 'VOLTAGE_TOOL_PRECHECK', toolId: tool.id, regionId });
                    for (const point of this.definition.voltageTestPoints.filter(point => point.regionId === regionId))
                        for (const phase of point.phases.filter(phase => tool.requiredPhases.includes(phase)))
                            add(`验电 ${phase}`, { type: 'VOLTAGE_TEST', toolId: tool.id, pointId: point.id, phase });
                    add('验电后工具检查', { type: 'VOLTAGE_TOOL_POSTCHECK', toolId: tool.id, regionId });
                }
                for (const point of this.definition.earthingPoints.filter(point => point.regionId === regionId))
                    for (const kit of this.definition.portableEarths.filter(kit => kit.earthingPointIds.includes(point.id))) {
                        const workId = `work:${context.actorId}:${device.id}`;
                        add('连接接地端', { type: 'PORTABLE_EARTH_GROUND_CONNECT', kitId: kit.id, earthingPointId: point.id, workId });
                        for (const phase of point.phases.filter(phase => kit.phases.includes(phase))) {
                            add(`连接导体端 ${phase}`, { type: 'PORTABLE_EARTH_PHASE_CONNECT', kitId: kit.id, earthingPointId: point.id, phase, workId });
                            add(`拆除导体端 ${phase}`, { type: 'PORTABLE_EARTH_PHASE_DISCONNECT', kitId: kit.id, phase });
                        }
                        add('拆除接地端', { type: 'PORTABLE_EARTH_GROUND_DISCONNECT', kitId: kit.id });
                    }
            }
        }
        for (const key of this.definition.keys.filter(key => state.safety?.enabled && !!state.safety.keys[key.id]))
            for (const lockId of key.lockIds) {
                const owner = this.permits.target({type:'SAFETY_KEY_INSERT',keyId:key.id,lockId});
                if(owner && (!this.scope.deviceIds.includes(owner) || (deviceId && owner!==deviceId))) continue;
                add('插入钥匙', { type: 'SAFETY_KEY_INSERT', keyId: key.id, lockId });
                add('取出钥匙', { type: 'SAFETY_KEY_REMOVE', keyId: key.id, lockId });
                for (const target of ['LOCKED', 'RELEASED'] as const)
                    add(target === 'LOCKED' ? '钥匙转至操作位' : '钥匙转至释放位', { type: 'SAFETY_KEY_TURN', keyId: key.id, lockId, target });
            }
        for (const exchange of this.definition.keyExchanges)
            if (exchange.keyIds.every(id => state.safety?.enabled && !!state.safety.keys[id]))
                add('执行钥匙交换', { type: 'KEY_EXCHANGE', exchangeId: exchange.id });
        if(state.safety?.enabled)for(const tool of Object.values(state.safety.voltageTools))if(tool.ownerId===context.actorId)add('取消未完成验电并归还工具',{type:'VOLTAGE_TOOL_CANCEL',toolId:tool.id});
        return [...new Map(actions.map(option=>[JSON.stringify(option.action),option])).values()].map(({ label, action }) => { const result = preview(action); return { id: JSON.stringify(action), label, action, available: result.success && result.allowed, result }; });
    }
}
export { isSafetyAction };
