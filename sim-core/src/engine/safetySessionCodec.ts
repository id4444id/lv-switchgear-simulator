/** 五防快照是完整事实边界：不靠缺字段补无电、未接地或无人。 */
import type { EnabledSafetyState, FivePreventionConfig, GlobalState, ScenarioFivePrevention, SafetyTopologyView } from '../types';
import { validateSafetyActionShape } from '../types/safetyActions';
import { validVoltageEvidence } from './VoltageTestEngine';
type Obj = Record<string, any>;
function fail(path: string): never { throw new Error(`会话快照损坏 state.safety.${path}`); }
function object(v: unknown, p: string): asserts v is Obj { if (!v || typeof v !== 'object' || Array.isArray(v))
    fail(p); }
function text(v: unknown, p: string): void { if (typeof v !== 'string' || !v.trim())
    fail(p); }
function number(v: unknown, p: string): void { if (typeof v !== 'number' || !Number.isFinite(v) || v < 0)
    fail(p); }
function integer(v: unknown, p: string): void { number(v, p); if (!Number.isSafeInteger(v))
    fail(p); }
function one(v: unknown, values: readonly unknown[], p: string): void { if (!values.includes(v))
    fail(p); }
function ids(v: unknown, expected: string[], p: string): asserts v is Obj { object(v, p); if (Object.keys(v).length !== expected.length || expected.some(id => !Object.hasOwnProperty.call(v, id)))
    fail(p); }
function nullable(v: unknown, p: string): void { if (v !== null)
    text(v, p); }
function stringList(v: unknown, p: string): asserts v is string[] { if (!Array.isArray(v) || v.some(item => typeof item !== 'string') || new Set(v).size !== v.length)
    fail(p); }
export function validateSafetySnapshot(state: GlobalState, definition: FivePreventionConfig | undefined, scope: ScenarioFivePrevention | undefined, simNow: number, digest: string,project?:(state:GlobalState)=>SafetyTopologyView): void {
    const value: unknown = state.safety;
    if (!scope?.enabled) {
        if (value !== undefined && (!value || typeof value !== 'object' || (value as Obj).enabled !== false || Object.keys(value).some(key => key !== 'enabled')))
            fail('未启用课程出现未知或启用安全域');
        return;
    }
    if (!definition)
        fail('启用课程缺少安全定义');
    object(value, '缺少完整安全域');
    const s = value as EnabledSafetyState;
    if (s.enabled !== true || s.definitionVersion !== definition.version || s.configDigest !== digest)
        fail('启用状态/配置摘要不兼容');
    const expected = scope.initialState;
    for (const field of ['isolationDevices', 'earthingDevices', 'portableEarths', 'compartments', 'keys', 'voltageTools'] as const) {
        ids(s[field], Object.keys(expected[field]), field);
        for (const [id, fact] of Object.entries(s[field])) {
            object(fact, `${field}.${id}`);
            if (fact.id !== id)
                fail(`${field}.${id}.id`);
            integer(fact.revision, `${field}.${id}.revision`);
        }
    }
    ids(s.regions, scope.regionIds, 'regions');
    for (const [id, value] of Object.entries(s.regions))
        integer(value.revision, `regions.${id}`);
    for (const [id, fact] of Object.entries(s.isolationDevices)) {
        one(fact.position, ['OPEN', 'CLOSED', 'INTERMEDIATE', 'MOVING', 'UNKNOWN'], `${id}.position`);
        one(fact.auxiliaryPosition, ['OPEN', 'CLOSED', 'INTERMEDIATE', 'MOVING', 'UNKNOWN'], `${id}.auxiliaryPosition`);
        if (typeof fact.jammed !== 'boolean')
            fail(`${id}.jammed`);
    }
    for (const [id, fact] of Object.entries(s.earthingDevices)) {
        one(fact.position, ['OPEN', 'CLOSED', 'MOVING', 'UNKNOWN'], `${id}.position`);
        one(fact.auxiliaryPosition, ['OPEN', 'CLOSED', 'MOVING', 'UNKNOWN'], `${id}.auxiliaryPosition`);
        if (fact.motion !== undefined)
            one(fact.motion, ['OPENING', 'CLOSING'], `${id}.motion`);
        if(definition.earthingDevices.find(device=>device.id===id)?.handleRequired) {
            if(typeof fact.jammed!=='boolean')fail(`${id}.jammed`);
            one(fact.handle,['STOWED','INSERTED','TURNING','UNKNOWN'],`${id}.handle`);nullable(fact.handleOwnerId,`${id}.handleOwnerId`);
            if(fact.handle==='STOWED'&&fact.handleOwnerId!==null||(fact.handle==='INSERTED'||fact.handle==='TURNING')&&!fact.handleOwnerId||(fact.position==='MOVING')!==(fact.handle==='TURNING')) fail(`${id}.操作柄与运动/占用冲突`);
        }
    }
    for (const [id, fact] of Object.entries(s.voltageTools)) {
        if(fact.retiredAt !== undefined || fact.replacedByToolId !== undefined) {
            number(fact.retiredAt, `${id}.retiredAt`);
            if(fact.retiredAt! > simNow || typeof fact.replacedByToolId !== 'string' || fact.replacedByToolId === id || !s.voltageTools[fact.replacedByToolId] || fact.ownerId !== null || fact.preCheck !== 'FAILED' || fact.postCheck !== 'FAILED') fail(`${id}.replacement`);
        }
        one(fact.condition, ['SERVICEABLE', 'FAULTED', 'UNKNOWN'], `${id}.condition`);
        one(fact.preCheck, ['PASSED', 'FAILED', 'NOT_DONE'], `${id}.preCheck`);
        one(fact.postCheck, ['PASSED', 'FAILED', 'NOT_DONE'], `${id}.postCheck`);
        nullable(fact.ownerId, `${id}.ownerId`);
        nullable(fact.regionId, `${id}.regionId`);
        integer(fact.conditionRevision, `${id}.conditionRevision`); integer(fact.inspectionSequence, `${id}.inspectionSequence`);
        if (fact.conditionRevision! > fact.revision || fact.inspectionSequence! > fact.revision) fail(`${id}.工具版本`);
        if ((fact.ownerId === null) !== (fact.regionId === null) || fact.regionId !== null && !scope.regionIds.includes(fact.regionId))
            fail(`${id}.owner/region`);
    }
    for (const [id, fact] of Object.entries(s.portableEarths)) {
        const kit = definition.portableEarths.find(item => item.id === id)!;
        one(fact.groundEnd, ['CONNECTED', 'DISCONNECTED', 'UNKNOWN'], `${id}.groundEnd`);
        ids(fact.conductors, kit.phases, `${id}.conductors`);
        nullable(fact.ownerId, `${id}.ownerId`);
        nullable(fact.workId, `${id}.workId`);
        const regions = new Set<string>();
        let connected = false;
        for (const [phase, connection] of Object.entries(fact.conductors)) {
            object(connection, `${id}.${phase}`);
            one(connection.state, ['CONNECTED', 'DISCONNECTED', 'UNKNOWN'], `${id}.${phase}.state`);
            if (connection.state === 'CONNECTED') {
                const point = definition.earthingPoints.find(point => point.id === connection.earthingPointId);
                if (!point || !kit.earthingPointIds.includes(point.id) || point.regionId !== connection.regionId || !scope.regionIds.includes(point.regionId) || !point.phases.includes(phase as any))
                    fail(`${id}.${phase}.connection`);
                regions.add(point.regionId);
                connected = true;
            }
        }
        if (fact.groundEnd === 'CONNECTED') {
            const point = definition.earthingPoints.find(item => item.id === fact.groundPointId);
            if (!point || !kit.earthingPointIds.includes(point.id) || !scope.regionIds.includes(point.regionId))
                fail(`${id}.groundPointId`);
            regions.add(point.regionId);
            connected = true;
        }
        if (regions.size > 1 || (connected && (!fact.ownerId || !fact.workId)))
            fail(`${id}.跨区域或缺少占用归属`);
        if (kit.groundFirst && Object.values(fact.conductors).some(connection => connection?.state === 'CONNECTED') && fact.groundEnd !== 'CONNECTED')
            fail(`${id}.缺少接地端`);
        if (fact.groundEnd === 'DISCONNECTED' && kit.phases.every(phase => fact.conductors[phase]?.state === 'DISCONNECTED') && (fact.ownerId !== null || fact.workId !== null))
            fail(`${id}.已收管仍占用`);
    }
    const occupiedLocks = new Set<string>();
    for (const [id, fact] of Object.entries(s.keys)) {
        const key = definition.keys.find(item => item.id === id)!;
        text(fact.location, `${id}.location`);
        one(fact.position, ['LOCKED', 'RELEASED', 'UNKNOWN'], `${id}.position`);
        if (typeof fact.lost !== 'boolean')
            fail(`${id}.lost`);
        const shared = ['OPERATOR', 'STORAGE'].includes(fact.location) || fact.location.startsWith('ACTOR:') || definition.keyExchanges.some(item => item.id === fact.location);
        if (!shared && !key.lockIds.includes(fact.location))
            fail(`${id}.location`);
        if (!shared) {
            if (occupiedLocks.has(fact.location))
                fail(`${id}.锁位重复占用`);
            occupiedLocks.add(fact.location);
        }
    }
    for (const [id, fact] of Object.entries(s.compartments)) {
        const definitionItem = definition.compartments.find(item => item.id === id)!;
        one(fact.door, ['OPEN', 'CLOSED', 'MOVING', 'UNKNOWN'], `${id}.door`);
        if (fact.doorObservation !== undefined)
            one(fact.doorObservation, ['OPEN', 'CLOSED', 'MOVING', 'UNKNOWN'], `${id}.doorObservation`);
        one(fact.locked, [true, false, 'UNKNOWN'], `${id}.locked`);
        stringList(fact.occupantIds, `${id}.occupantIds`);
        if (fact.shutter !== undefined || definitionItem.shutterRequired)
            one(fact.shutter, ['OPEN', 'CLOSED', 'MOVING', 'UNKNOWN'], `${id}.shutter`);
        if (fact.occupantIds.length && fact.door === 'CLOSED' || fact.locked === true && fact.door === 'OPEN')
            fail(`${id}.门锁人员冲突`);
    }
    for (const field of ['observations', 'voltageTests', 'verifications', 'permits', 'faults'] as const)
        object(s[field], field);
    for (const [id, fault] of Object.entries(s.faults)) {
        if (fault.id !== id)
            fail(`faults.${id}.id`);
        one(fault.kind, ['POSITION_MISMATCH', 'INDICATOR_FAILURE', 'VOLTAGE_TOOL_FAILURE', 'LOCK_JAM'], `${id}.kind`);
        if (typeof fault.active !== 'boolean')
            fail(`${id}.active`);
        integer(fault.revision, `${id}.revision`);
        if (![...definition.isolationDevices, ...definition.earthingDevices, ...definition.compartments, ...definition.doors, ...definition.voltageTools, ...definition.voltageTestPoints].some(target => target.id === fault.targetId))
            fail(`${id}.targetId`);
    }
    for (const [id, record] of Object.entries(s.observations)) {
        if (record.id !== id)
            fail(`${id}.id`);
        const point = definition.voltageTestPoints.find(point => point.id === record.pointId);
        if (!point || point.regionId !== record.regionId || !point.phases.includes(record.phase) || !s.voltageTools[record.sensorId])
            fail(`${id}.point/sensor`);
        one(record.indication, ['LIVE', 'DEAD', 'UNKNOWN'], `${id}.indication`);
        number(record.observedAt, `${id}.observedAt`);
        integer(record.sensorRevision, `${id}.sensorRevision`);
        if (record.observedAt > simNow || record.sensorRevision > s.voltageTools[record.sensorId].revision)
            fail(`${id}.未来观测`);
    }
    for (const [id, record] of Object.entries(s.voltageTests)) {
        const tool = definition.voltageTools.find(tool => tool.id === record.toolId);
        if (record.id !== id || !tool || !scope.regionIds.includes(record.regionId))
            fail(`${id}.reference`);
        text(record.actorId, `${id}.actorId`);
        one(record.status, ['IN_PROGRESS', 'VALID', 'LIVE', 'UNKNOWN', 'FAILED', 'STALE'], `${id}.status`);
        one(record.preCheck, ['PASSED', 'FAILED', 'NOT_DONE'], `${id}.preCheck`);
        one(record.postCheck, ['PASSED', 'FAILED', 'NOT_DONE'], `${id}.postCheck`);
        if (record.configDigest !== digest)
            fail(`${id}.configDigest`);
        integer(record.regionRevision, `${id}.regionRevision`);
        integer(record.toolRevision, `${id}.toolRevision`);
        if(record.cancelledAt !== undefined) {number(record.cancelledAt,`${id}.cancelledAt`);if(record.cancelledAt < record.startedAt || record.cancelledAt > simNow || record.status !== 'FAILED' || record.completedAt !== undefined || record.expiresAt !== undefined)fail(`${id}.cancelledAt`);}
        integer(record.inspectionSequence, `${id}.inspectionSequence`);
        number(record.startedAt, `${id}.startedAt`);
        if (record.startedAt > simNow || record.regionRevision > s.regions[record.regionId].revision || record.toolRevision > s.voltageTools[record.toolId].conditionRevision! || record.inspectionSequence > s.voltageTools[record.toolId].inspectionSequence!)
            fail(`${id}.未来依赖`);
        object(record.phaseResults, `${id}.phaseResults`);
        object(record.pointResults, `${id}.pointResults`);
        stringList(record.pointIds, `${id}.pointIds`);
        for (const [phase, result] of Object.entries(record.phaseResults)) {
            if (!tool.requiredPhases.includes(phase as any))
                fail(`${id}.phase`);
            one(result, ['LIVE', 'DEAD', 'UNKNOWN'], `${id}.result`);
        }
        for (const [pointId, results] of Object.entries(record.pointResults)) {
            const point = definition.voltageTestPoints.find(item => item.id === pointId);
            if (!point || point.regionId !== record.regionId || !record.pointIds.includes(pointId))
                fail(`${id}.point`);
            object(results, `${id}.pointResults.${pointId}`);
            for (const [phase, result] of Object.entries(results)) {
                if (!point.phases.includes(phase as any))
                    fail(`${id}.phase`);
                one(result, ['LIVE', 'DEAD', 'UNKNOWN'], `${id}.pointResult`);
            }
        }
        for (const pointId of record.pointIds)
            if (!record.pointResults[pointId])
                fail(`${id}.pointIds`);
        for (const phase of tool.requiredPhases) {
            const samples = Object.values(record.pointResults).map(results => results[phase]).filter(result => result !== undefined);
            const aggregate = samples.includes('LIVE') ? 'LIVE' : samples.includes('UNKNOWN') ? 'UNKNOWN' : samples.length ? 'DEAD' : undefined;
            if (record.phaseResults[phase] !== aggregate)
                fail(`${id}.采样汇总不一致`);
        }
        if (record.completedAt !== undefined) {
            number(record.completedAt, `${id}.completedAt`);
            if (record.completedAt < record.startedAt || record.completedAt > simNow || record.expiresAt !== record.completedAt + tool.evidenceValidityMs)
                fail(`${id}.completed/expiry`);
        }
        if (record.status === 'VALID' && !validVoltageEvidence(definition, { ...s, voltageTests: { [id]: record } }, record.regionId, { simNow: Math.min(simNow, record.expiresAt === undefined ? simNow : record.expiresAt - 0.001), operator: 'TRAINEE', actorId: record.actorId, mode: 'practice', configDigest: digest, inputKind: 'CONTROLLABLE_COMMAND' }))
            fail(`${id}.无效记录标为VALID`);
        if(record.status==='VALID'&&project?.(state).regions[record.regionId]?.voltage!=='DEAD')fail(`${id}.当前物理路径不能证明教学区域无电`);
    }
    for (const [id, record] of Object.entries(s.verifications)) {
        if (record.id !== id || !scope.deviceIds.includes(record.deviceId) || record.configDigest !== digest)
            fail(`${id}.verification`);
        text(record.actorId, `${id}.actorId`);
        number(record.verifiedAt, `${id}.verifiedAt`);
        if (record.verifiedAt > simNow)
            fail(`${id}.未来核对`);
        if (record.invalidatedAt !== undefined) {
            number(record.invalidatedAt, `${id}.invalidatedAt`);
            if (record.invalidatedAt < record.verifiedAt || record.invalidatedAt > simNow)
                fail(`${id}.核对失效时刻`);
        }
    }
    for (const [id, permit] of Object.entries(s.permits)) {
        const ticket = definition.tickets.find(ticket => ticket.id === permit.ticketId), step = ticket?.steps.find(step => step.id === permit.stepId);
        if (permit.id !== id || !ticket || !step || permit.ticketVersion !== ticket.version || permit.deviceId !== step.deviceId || !scope.deviceIds.includes(permit.deviceId) || permit.configDigest !== digest)
            fail(`${id}.permit`);
        text(permit.actorId, `${id}.actorId`);
        one(permit.operator, step.allowedOperators, `${id}.operator`);
        number(permit.issuedAt, `${id}.issuedAt`);
        if (permit.issuedAt > simNow || permit.expiresAt !== permit.issuedAt + ticket.validForMs)
            fail(`${id}.expiry`);
        stringList(permit.allowedActions, `${id}.allowedActions`);
        if (JSON.stringify(permit.allowedActions) !== JSON.stringify(step.allowedActions))
            fail(`${id}.allowedActions`);
        if(permit.targetObjectId!==step.targetObjectId) fail(`${id}.targetObjectId`);
        ids(permit.dependencyRevisions, step.regionIds, `${id}.dependencies`);
        for (const [region, revision] of Object.entries(permit.dependencyRevisions)) {
            integer(revision, `${id}.revision`);
            if (revision > s.regions[region].revision)
                fail(`${id}.未来授权`);
        }
        if (permit.consumedByCommandId !== undefined)
            text(permit.consumedByCommandId, `${id}.consumed`);
        if (permit.invalidatedReason !== undefined)
            text(permit.invalidatedReason, `${id}.invalidated`);
    }
    if (!Array.isArray(s.pendingTasks) || !Array.isArray(s.incidents))
        fail('tasks/incidents');
    const tasks = new Set<string>(), targets = new Set<string>();
    for (const task of s.pendingTasks) {
        text(task.id, 'task.id');
        if (tasks.has(task.id) || targets.has(task.targetId))
            fail('重复任务或工具');
        tasks.add(task.id);
        targets.add(task.targetId);
        number(task.remainingMs, 'task.remainingMs');
        text(task.causeId, 'task.causeId');
        text(task.actorId, 'task.actorId');
        one(task.operator, ['TRAINEE', 'SCRIPT', 'SYSTEM'], 'task.operator');
        if (task.actorId !== task.operator.toLowerCase())
            fail('task.actor');
        validateSafetyActionShape(task.action);
        object(task.dependencyRevisions, 'task.dependencyRevisions');
        if (!Object.keys(task.dependencyRevisions).length)
            fail('task.dependencies');
        for (const [id, revision] of Object.entries(task.dependencyRevisions)) {
            integer(revision, 'task.revision');
            if (!scope.regionIds.includes(id) || revision > s.regions[id].revision)
                fail('task.未来依赖');
        }
        if (task.toolRevision !== undefined)
            integer(task.toolRevision, 'task.toolRevision');
        const a = task.action;
        if (task.kind === 'VOLTAGE_TEST') {
            integer(task.toolRevision,'task.toolRevision'); integer(task.inspectionSequence,'task.inspectionSequence');
            if (a.type !== 'VOLTAGE_TEST' || a.toolId !== task.targetId || task.remainingMs > (definition.voltageTools.find(tool => tool.id === a.toolId)?.testDurationMs ?? -1) || s.voltageTools[task.targetId]?.ownerId !== task.actorId)
                fail('task.voltage');
        }
        else if (task.kind === 'EARTHING_MOTION') {
            if (!('earthingDeviceId' in a) || !['EARTHING_OPEN','EARTHING_CLOSE'].includes(a.type) || a.earthingDeviceId !== task.targetId || s.earthingDevices[task.targetId]?.position !== 'MOVING' || task.remainingMs > (definition.earthingDevices.find(device => device.id === task.targetId)?.motionMs ?? -1))
                fail('task.earthing');
        }
        else if (task.kind === 'DOOR_MOTION') {
            if (!('compartmentId' in a) || !['COMPARTMENT_OPEN', 'COMPARTMENT_CLOSE'].includes(a.type) || a.compartmentId !== task.targetId || s.compartments[task.targetId]?.door !== 'MOVING' || task.remainingMs > (definition.compartments.find(device => device.id === task.targetId)?.motionMs ?? -1))
                fail('task.door');
        }
        else
            fail('task.kind');
    }
    for (const fact of Object.values(s.earthingDevices))
        if ((fact.position === 'MOVING') !== s.pendingTasks.some(task => task.kind === 'EARTHING_MOTION' && task.targetId === fact.id))
            fail(`${fact.id}.孤立运动`);
    for (const fact of Object.values(s.compartments))
        if ((fact.door === 'MOVING') !== s.pendingTasks.some(task => task.kind === 'DOOR_MOTION' && task.targetId === fact.id))
            fail(`${fact.id}.孤立运动`);
    const incidentIds = new Set<string>();
    for (const incident of s.incidents) {
        text(incident.id, 'incident.id');
        if (incidentIds.has(incident.id) || !scope.regionIds.includes(incident.regionId))
            fail('incident.reference');
        incidentIds.add(incident.id);
        one(incident.kind, ['LIVE_GROUND', 'LIVE_ACCESS', 'UNKNOWN_BOUNDARY', 'SOURCE_PARALLEL'], 'incident.kind');
        one(incident.status, ['ACTIVE', 'RESOLVED'], 'incident.status');
        one(incident.attribution, ['USER_ACTION', 'EXTERNAL_SUPPLY', 'DEVICE_FAULT'], 'incident.attribution');
        text(incident.inputEventId, 'incident.inputEventId');
        number(incident.detectedAt, 'incident.detectedAt');
        if (incident.detectedAt > simNow)
            fail('incident.未来');
        if (incident.status === 'RESOLVED') {
            number(incident.resolvedAt, 'incident.resolvedAt');
            if (incident.resolvedAt! < incident.detectedAt || incident.resolvedAt! > simNow)
                fail('incident.resolvedAt');
        }
        stringList(incident.relatedIds, 'incident.relatedIds');
        if (!Array.isArray(incident.sourcePaths))
            fail('incident.paths');
        for (const path of incident.sourcePaths) {
            text(path.sourceId, 'incident.source');
            one(path.certainty, ['CONFIRMED', 'POSSIBLE'], 'incident.certainty');
            stringList(path.edgeIds, 'incident.edgeIds');
            if (!Array.isArray(path.nodeIds) || path.nodeIds.some(node => typeof node !== 'string'))
                fail('incident.nodes');
        }
    }
}
