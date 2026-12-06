import type { EnabledSafetyState, FivePreventionConfig } from 'lv-switchgear-sim-core';

const CONNECTION = { CONNECTED: '已连接', DISCONNECTED: '未连接', UNKNOWN: '未知' };
const TOOL_STATUS = {UNSELECTED:'未选',SELECTED:'已选',TESTING:'检测中',CANCELLED:'已取消',FAULTED:'故障',COMPLETE:'完成（当前证据有效）'};
const CHECK = { PASSED: '通过', FAILED: '失败', NOT_DONE: '未做' };
export function SafetyToolList({ definition, safety }: {
    definition: Readonly<FivePreventionConfig>;
    safety: Readonly<EnabledSafetyState>;
}) {
    return <section aria-label="验电与接地教学工具运行状态">
        <h3>工具状态</h3>
        <p>观察指示不等于验电合格；中断或切柜不会撤销已连接地线。</p>
        <ul>{definition.voltageTools.map(tool => {
            const state = safety.voltageTools[tool.id];
            return <li key={tool.id} data-tool-id={tool.id}><strong>{tool.label} · {tool.id}</strong>
                {state ? <><div>检测流程：{state.presentationStatus ? TOOL_STATUS[state.presentationStatus] : '未核验当前流程'}</div>{state.retiredAt !== undefined && <p role="status">已停用，替换工具：{state.replacedByToolId}；原工具故障与检查记录保留，不得继续领用。</p>}<div>工具：{({ SERVICEABLE: '可用', FAULTED: '故障', UNKNOWN: '未知' })[state.condition]}；前检：{CHECK[state.preCheck]}；后检：{CHECK[state.postCheck]}</div>
                    <div>持有人：{state.ownerId ?? '未分配'}；区域：{state.regionId ?? '未指定'}</div>
                    {state.condition === 'SERVICEABLE' && state.preCheck === 'NOT_DONE' && <p role="note">工具尚未完成本次前检；教员恢复工具不会复活旧证据，需重新前检、逐点逐相验电及后检。</p>}</> : <p>运行状态缺失，不能视为可用。</p>}
                <div>适用电压域：{tool.voltageDomainIds.join('、')}；分相：{tool.requiredPhases.join('、')}</div>
                <div>教学有效期：{tool.evidenceValidityMs} ms；非实机校准参数。</div>
            </li>;
        })}</ul>
        <ul>{definition.portableEarths.map(kit => {
            const state = safety.portableEarths[kit.id];
            return <li key={kit.id}><strong>{kit.label} · {kit.id}</strong>
                {state ? <><div>接地端：{CONNECTION[state.groundEnd]}；接地点：{state.groundPointId ?? '未指定'}</div>
                    <ul aria-label={`${kit.label}各导体连接`}>{kit.phases.map(phase => {
                        const connection = state.conductors[phase];
                        return <li key={phase}>{phase}：{connection ? CONNECTION[connection.state] : '状态缺失（未知）'}{connection?.state === 'CONNECTED' ? ` · ${connection.earthingPointId} / ${connection.regionId}` : ''}</li>;
                    })}</ul><div>持有人：{state.ownerId ?? '未分配'}；作业：{state.workId ?? '未指定'}</div></> : <p>运行状态缺失，接地状态未知。</p>}
            </li>;
        })}</ul>
        {definition.voltageTools.length === 0 && definition.portableEarths.length === 0 && <p>未配置验电或便携接地工具，不推断已经验电或接地。</p>}
        <h3>钥匙库存</h3>
        <p>静态挡位：锁定 / 释放 / 未知；位置和归属只读核心状态。</p>
        <ul>{definition.keys.map(key => {
            const state = safety.keys[key.id];
            return <li key={key.id}>{key.id}：{state ? <>{state.location}；{({ LOCKED: '锁定', RELEASED: '释放', UNKNOWN: '未知' })[state.position]}；{state.lost ? '已遗失' : '未标遗失'}</> : '库存状态缺失（未知）'}</li>;
        })}</ul>
        {definition.keys.length === 0 && <p>未配置五防钥匙；不据此推断现场没有钥匙联锁。</p>}
        <h3>验电记录</h3>
        <p>记录状态不代替当前动作预检与提交校验。长流程中若证据失效，请重新取得区域授权，完成前检、逐点逐相验电及后检，再继续处置或交接。</p>
        <ul>{Object.values(safety.voltageTests).map(record => <li key={record.id} data-voltage-record-id={record.id} data-tool-id={record.toolId}>
            {record.id} · {record.regionId} · {({ IN_PROGRESS: '进行中', VALID: '记录有效', LIVE: '发现带电', UNKNOWN: '未知', FAILED: '失败', STALE: '失效' })[record.status]}
            <div>点位：{record.pointIds.join('、') || '未检测'}；分相：{Object.entries(record.phaseResults).map(([phase, value]) => `${phase}=${value}`).join('、') || '未检测'}</div>
            <div>前检：{CHECK[record.preCheck]}；后检：{CHECK[record.postCheck]}；期限（模拟时间）：{record.expiresAt ?? '未形成'}</div>
            <details><summary>规定检测点与各相观测</summary>
                <p>无电观测仅表示该点该相结果；仍须全部规定点相、前后检及当前有效证据，才能用于接地。</p>
                <ul>{definition.voltageTestPoints.filter(point => point.regionId === record.regionId).map(point => <li key={point.id} data-voltage-point-id={point.id}>
                    <strong>{point.id}</strong>
                    <ul>{point.phases.map(phase => {
                        const sample = record.pointResults?.[point.id]?.[phase];
                        const label = sample === undefined ? '未检测' : sample === 'LIVE' ? '带电' : sample === 'DEAD' ? '无电观测' : '未知';
                        return <li key={phase} data-voltage-phase={phase}>{phase}：{label}</li>;
                    })}</ul>
                </li>)}</ul>
            </details>
        </li>)}</ul>
        {Object.keys(safety.voltageTests).length === 0 && <p>尚无验电记录。</p>}
    </section>;
}
