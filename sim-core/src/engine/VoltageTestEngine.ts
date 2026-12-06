import type { EnabledSafetyState, FivePreventionConfig, SafetyAction, SafetyEvaluationContext, SafetyTopologyView } from '../types';
import { safetyRequire } from './safetyErrors';
export function validVoltageEvidence(definition: FivePreventionConfig, safety: EnabledSafetyState, regionId: string, context: SafetyEvaluationContext): boolean {
    return Object.values(safety.voltageTests).some(record => record.regionId === regionId && record.status === 'VALID' && record.preCheck === 'PASSED' && record.postCheck === 'PASSED'
        && record.configDigest === context.configDigest && record.regionRevision === safety.regions[regionId]?.revision && record.expiresAt !== undefined && record.expiresAt > context.simNow
        && record.actorId === context.actorId && record.completedAt !== undefined && record.completedAt <= context.simNow
        && safety.voltageTools[record.toolId]?.condition === 'SERVICEABLE' && (safety.voltageTools[record.toolId]?.conditionRevision ?? safety.voltageTools[record.toolId]?.revision) === record.toolRevision
        && !Object.values(safety.faults).some(fault => fault.active && fault.targetId === record.toolId && fault.kind === 'VOLTAGE_TOOL_FAILURE')
        && !Object.values(safety.faults).some(fault => fault.active && fault.kind === 'INDICATOR_FAILURE' && definition.voltageTestPoints.some(point => point.id === fault.targetId && point.regionId === regionId))
        && definition.voltageTools.find(tool => tool.id === record.toolId)?.requiredPhases.every(phase => record.phaseResults[phase] === 'DEAD')
        && definition.voltageTestPoints.filter(point => point.regionId === regionId).every(point => point.phases.every(phase => record.pointResults?.[point.id]?.[phase] === 'DEAD'))
        && definition.regions.find(region => region.id === regionId)?.terminalIds.every(terminalId => record.pointIds.some(pointId => definition.voltageTestPoints.some(point => point.id === pointId && point.regionId === regionId && point.terminalIds.includes(terminalId)))));
}
export function voltageEvidenceStatus(definition:FivePreventionConfig,safety:EnabledSafetyState,regionId:string,context:SafetyEvaluationContext):'VALID'|'MISSING'|'STALE'|'UNKNOWN' {
    if(validVoltageEvidence(definition,safety,regionId,context))return 'VALID';
    const records=Object.values(safety.voltageTests).filter(record=>record.regionId===regionId&&record.actorId===context.actorId).sort((a,b)=>b.startedAt-a.startedAt||b.inspectionSequence-a.inspectionSequence);
    if(Object.values(safety.faults).some(fault=>fault.active&&(definition.voltageTestPoints.some(point=>point.id===fault.targetId&&point.regionId===regionId)||definition.voltageTools.some(tool=>tool.id===fault.targetId&&records.some(record=>record.toolId===tool.id)))))return 'UNKNOWN';
    const record=records[0];
    if(!record) {const region=definition.regions.find(region=>region.id===regionId),tools=definition.voltageTools.filter(tool=>region&&tool.voltageDomainIds.includes(region.voltageDomainId));return tools.length&&tools.every(tool=>safety.voltageTools[tool.id]?.condition!=='SERVICEABLE')?'UNKNOWN':'MISSING';}
    if(safety.voltageTools[record.toolId]?.condition!=='SERVICEABLE'||record.status==='FAILED'||record.status==='UNKNOWN'||record.status==='LIVE')return 'UNKNOWN';
    if(record.status==='STALE'||record.expiresAt!==undefined&&record.expiresAt<=context.simNow||record.regionRevision!==safety.regions[regionId]?.revision||record.toolRevision!==(safety.voltageTools[record.toolId]?.conditionRevision??safety.voltageTools[record.toolId]?.revision))return 'STALE';
    return 'MISSING';
}
export class VoltageTestEngine {
    constructor(private readonly definition: FivePreventionConfig) { }
    plan(action: Extract<SafetyAction, {
        toolId: string;
    }>, safety: EnabledSafetyState, view: SafetyTopologyView, context: SafetyEvaluationContext): void {
        const tool = this.definition.voltageTools.find(item => item.id === action.toolId), fact = safety.voltageTools[action.toolId];
        safetyRequire(tool && fact, 'UNKNOWN_VOLTAGE_TOOL', '验电工具未配置或状态缺失。');
        if(action.type === 'VOLTAGE_TOOL_REPLACE') {
            const replacement = safety.voltageTools[action.replacementToolId];
            const inventory = this.definition.voltageTools.find(item => item.id === action.replacementToolId);
            const region = this.definition.regions.find(item => item.id === action.regionId);
            safetyRequire(context.operator !== 'SYSTEM', 'TOOL_REPLACEMENT_ROLE', '学员更换必须由实际操作者执行。');
            safetyRequire(region && view.regions[region.id]?.voltage === 'DEAD', 'TOOL_REPLACEMENT_ISOLATION', '更换前必须确认目标区域隔离无电。');
            safetyRequire(fact.retiredAt === undefined && (fact.condition !== 'SERVICEABLE' || Object.values(safety.faults).some(f => f.active && f.targetId === tool.id && f.kind === 'VOLTAGE_TOOL_FAILURE')), 'TOOL_NOT_FAILED', '仅可停用故障工具。');
            safetyRequire(!fact.ownerId || fact.ownerId === context.actorId, 'VOLTAGE_TOOL_IN_USE', '故障工具被其他操作者占用。');
            safetyRequire(replacement && inventory && replacement.id !== fact.id && !replacement.ownerId && replacement.retiredAt === undefined && replacement.condition === 'SERVICEABLE' && inventory.voltageDomainIds.includes(region.voltageDomainId) && !Object.values(safety.faults).some(f => f.active && f.targetId === inventory.id), 'REPLACEMENT_UNAVAILABLE', '库存工具健康、占用或适用电压域不满足要求。');
            safetyRequire(!safety.pendingTasks.some(task => task.targetId === inventory.id || task.targetId === tool.id), 'SAFETY_DEVICE_BUSY', '请先取消未完成工具任务。');
            fact.retiredAt = context.simNow; fact.replacedByToolId = replacement.id;
            fact.conditionRevision = (fact.conditionRevision ?? fact.revision) + 1;
            fact.ownerId = null; fact.regionId = null; fact.preCheck = 'FAILED'; fact.postCheck = 'FAILED'; fact.revision++;
            replacement.conditionRevision = (replacement.conditionRevision ?? replacement.revision) + 1;
            replacement.preCheck = 'NOT_DONE'; replacement.postCheck = 'NOT_DONE'; replacement.regionId = null; replacement.revision++;
            for(const record of Object.values(safety.voltageTests)) if(record.toolId === fact.id || record.toolId === replacement.id) record.status = record.cancelledAt !== undefined ? 'FAILED' : 'STALE';
            return;
        }
        safetyRequire(!fact.ownerId || fact.ownerId === context.actorId || (action.type==='VOLTAGE_TOOL_CANCEL'&&context.operator==='SYSTEM'), 'VOLTAGE_TOOL_IN_USE', '验电工具由其他操作者占用。');
        if(action.type==='VOLTAGE_TOOL_CANCEL') {
            if(!fact.ownerId&&!safety.pendingTasks.some(task=>task.targetId===tool.id))return;
            if(fact.ownerId && fact.regionId) {
                const id=`voltage:${tool.id}:${fact.regionId}:${fact.inspectionSequence}`;
                if(!safety.voltageTests[id])safety.voltageTests[id]={id,toolId:tool.id,actorId:fact.ownerId,regionId:fact.regionId,phaseResults:{},pointResults:{},pointIds:[],startedAt:context.simNow,configDigest:context.configDigest,regionRevision:safety.regions[fact.regionId].revision,toolRevision:fact.conditionRevision??fact.revision,inspectionSequence:fact.inspectionSequence??0,preCheck:fact.preCheck,postCheck:'NOT_DONE',status:'IN_PROGRESS'};
            }
            for(const record of Object.values(safety.voltageTests))if(record.toolId===tool.id&&record.inspectionSequence===fact.inspectionSequence&&['IN_PROGRESS','LIVE','UNKNOWN'].includes(record.status)){record.status='FAILED';record.cancelledAt=context.simNow;delete record.completedAt;delete record.expiresAt;}
            safety.pendingTasks=safety.pendingTasks.filter(task=>task.targetId!==tool.id);fact.ownerId=null;fact.regionId=null;fact.preCheck=fact.condition==='SERVICEABLE'?'NOT_DONE':'FAILED';fact.postCheck=fact.preCheck;fact.revision++;return;
        }
        safetyRequire(fact.retiredAt === undefined, 'VOLTAGE_TOOL_RETIRED', '已停用工具不得重新使用。');
        safetyRequire(fact.condition === 'SERVICEABLE' && !Object.values(safety.faults).some(fault => fault.active && fault.targetId === tool.id && fault.kind === 'VOLTAGE_TOOL_FAILURE'), 'VOLTAGE_TOOL_UNSERVICEABLE', '验电工具状态未知或存在故障。');
        safetyRequire(!fact.ownerId || fact.ownerId === context.actorId, 'VOLTAGE_TOOL_IN_USE', '验电工具由其他操作者占用。');
        const regionId = 'regionId' in action ? action.regionId : this.definition.voltageTestPoints.find(point => point.id === action.pointId)?.regionId;
        const region = this.definition.regions.find(item => item.id === regionId);
        safetyRequire(region && tool.voltageDomainIds.includes(region.voltageDomainId), 'VOLTAGE_TOOL_DOMAIN', '工具不适用于目标区域电压域。');
        fact.conditionRevision ??= fact.revision;
        fact.inspectionSequence ??= 0;
        if (action.type === 'VOLTAGE_TOOL_PRECHECK') {
            safetyRequire(this.definition.voltageTestPoints.some(point=>point.regionId===regionId&&point.phases.some(phase=>tool.requiredPhases.includes(phase))),'NO_VOLTAGE_TEST_POINTS','该区域未配置可用检测点，不能领取本区域验电任务。');
            safetyRequire(!fact.regionId || fact.regionId === regionId, 'VOLTAGE_TOOL_REGION_IN_USE', '请先结束当前区域验电，再转移工具。');
            fact.ownerId = context.actorId;
            fact.regionId = regionId!;
            fact.preCheck = 'PASSED';
            fact.postCheck = 'NOT_DONE';
            fact.revision++;
            fact.inspectionSequence++;
            for (const record of Object.values(safety.voltageTests))
                if (record.toolId === tool.id && record.status === 'IN_PROGRESS')
                    record.status = 'STALE';
            return;
        }
        safetyRequire(fact.ownerId === context.actorId && fact.regionId === regionId && (!tool.requiresPreCheck || fact.preCheck === 'PASSED'), 'VOLTAGE_PRECHECK_REQUIRED', '先显式完成本区域工具检查。');
        const id = `voltage:${tool.id}:${regionId}:${fact.inspectionSequence}`;
        if (action.type === 'VOLTAGE_TEST') {
            const point = this.definition.voltageTestPoints.find(item => item.id === action.pointId);
            safetyRequire(point && point.phases.includes(action.phase) && tool.requiredPhases.includes(action.phase), 'WRONG_VOLTAGE_POINT_PHASE', '验电点或相别不适用。');
            const previous = safety.voltageTests[id];
            const record = previous ?? { id, toolId: tool.id, actorId: context.actorId, regionId: regionId!, phaseResults: {}, pointResults: {}, pointIds: [], startedAt: context.simNow, configDigest: context.configDigest, regionRevision: safety.regions[regionId!].revision, toolRevision: fact.conditionRevision, inspectionSequence: fact.inspectionSequence, preCheck: fact.preCheck, postCheck: 'NOT_DONE' as const, status: 'IN_PROGRESS' as const };
            safetyRequire(record.regionRevision === safety.regions[regionId!].revision, 'VOLTAGE_RECORD_STALE', '电气边界变化后必须重新检查工具并验电。');
            const terminalConditions = point.terminalIds.map(id => view.regions[point.regionId]?.terminalVoltages[id] ?? 'UNKNOWN');
            const sensorFailed = Object.values(safety.faults).some(fault => fault.active && fault.targetId === point.id && fault.kind === 'INDICATOR_FAILURE');
            const result = sensorFailed ? 'UNKNOWN' : terminalConditions.includes('LIVE') ? 'LIVE' : terminalConditions.includes('UNKNOWN') || !terminalConditions.length ? 'UNKNOWN' : 'DEAD';
            const samples = record.pointResults[point.id] ?? (record.pointResults[point.id] = {}), old = samples[action.phase];
            samples[action.phase] = old === 'LIVE' || result === 'LIVE' ? 'LIVE' : old === 'UNKNOWN' || result === 'UNKNOWN' ? 'UNKNOWN' : 'DEAD';
            const phaseSamples = Object.values(record.pointResults).map(samples => samples[action.phase]);
            record.phaseResults[action.phase] = phaseSamples.includes('LIVE') ? 'LIVE' : phaseSamples.includes('UNKNOWN') ? 'UNKNOWN' : 'DEAD';
            if (!record.pointIds.includes(point.id))
                record.pointIds.push(point.id);
            if (result !== 'DEAD')
                record.status = result;
            safety.voltageTests[id] = record;
            safety.observations[`${point.id}:${action.phase}`] = { id: `${point.id}:${action.phase}`, pointId: point.id, regionId: point.regionId, phase: action.phase, indication: result, observedAt: context.simNow, sensorId: tool.id, sensorRevision: fact.conditionRevision };
            return;
        }
        const record = safety.voltageTests[id];
        safetyRequire(record && tool.requiredPhases.every(phase => record.phaseResults[phase] !== undefined), 'VOLTAGE_PHASES_MISSING', '验电漏相，不能结束检查。');
        safetyRequire(this.definition.voltageTestPoints.filter(point => point.regionId === regionId).every(point => point.phases.every(phase => record.pointResults[point.id]?.[phase] !== undefined)), 'VOLTAGE_POINT_PHASES_MISSING', '必须完成每个规定检测点的各相验电，不能用其他点同相结果代替。');
        safetyRequire(region!.terminalIds.every(terminalId => record.pointIds.some(pointId => this.definition.voltageTestPoints.some(point => point.id === pointId && point.terminalIds.includes(terminalId)))), 'VOLTAGE_POINTS_MISSING', '验电点未覆盖规定端子。');
        fact.postCheck = 'PASSED';
        record.postCheck = 'PASSED';
        record.completedAt = context.simNow;
        record.expiresAt = context.simNow + tool.evidenceValidityMs;
        if (context.inputEventId)
            record.inputEventId = context.inputEventId;
        record.status = record.regionRevision !== safety.regions[regionId!].revision ? 'STALE' : tool.requiredPhases.some(phase => record.phaseResults[phase] === 'LIVE') ? 'LIVE' : tool.requiredPhases.some(phase => record.phaseResults[phase] === 'UNKNOWN') ? 'UNKNOWN' : 'VALID';
        fact.ownerId = null;
        fact.regionId = null;
    }
}
