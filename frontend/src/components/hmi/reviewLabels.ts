// 复盘/记录共用的中文业务名称映射（K-01、K-02）
// 主界面用业务语言呈现，原始代码只留在“诊断详情”里
export const OP_LABELS: Record<string, string> = {
    OPEN: '分闸', CLOSE: '合闸', BREAKER_OPEN: '分闸', BREAKER_CLOSE: '合闸',
    RACK_IN: '摇入一档', RACK_OUT: '摇出一档', BREAKER_RACK_IN: '摇入一档', BREAKER_RACK_OUT: '摇出一档',
    CHARGE: '手动储能', BREAKER_CHARGE: '手动储能',
    LOTO_ATTACH: '悬挂锁牌', LOTO_REMOVE: '摘除锁牌', LOTO_TAG_ON: '悬挂锁牌', LOTO_TAG_OFF: '摘除锁牌',
    KEY_INSERT: '插入钥匙', KEY_REMOVE: '拔出钥匙',
    RESET_TRIP: '机械复位', BREAKER_RESET: '机械复位', RESET_PROTECTION: '保护指示复位',
    SWITCH_ON: '旋转开关闭合', SWITCH_OFF: '旋转开关断开', SWITCH_CLOSE: '旋转开关闭合', SWITCH_OPEN: '旋转开关断开',
    ATS_SET_SOURCE: 'ATS 选择电源', ATS_CLOSE_OUTPUT: 'ATS 输出闭合', ATS_OPEN_OUTPUT: 'ATS 输出断开',
    SOURCE_CHANGE: '电源状态变化', BREAKER_TRIP: '保护脱扣',
    CABINET_CONTROL: '柜内操作',
    VERIFY_DEVICE: '核对设备身份', AUTHORIZE_OPERATION: '取得操作票授权',
    ISOLATION_OPEN: '隔离分闸', ISOLATION_CLOSE: '隔离合闸',
    EARTHING_OPEN: '地刀分闸', EARTHING_CLOSE: '地刀合闸',
    EARTHING_HANDLE_INSERT: '插入地刀操作柄', EARTHING_HANDLE_REMOVE: '收回地刀操作柄', EARTHING_ABORT: '中断地刀操作',
    VOLTAGE_TOOL_PRECHECK: '验电前工具检查', VOLTAGE_TOOL_POSTCHECK: '验电后工具检查', VOLTAGE_TEST: '逐相验电', VOLTAGE_TOOL_CANCEL: '取消未完成验电并归还工具',
    PORTABLE_EARTH_GROUND_CONNECT: '连接接地端', PORTABLE_EARTH_GROUND_DISCONNECT: '拆除接地端', PORTABLE_EARTH_PHASE_CONNECT: '连接导体端', PORTABLE_EARTH_PHASE_DISCONNECT: '拆除导体端',
    COMPARTMENT_UNLOCK: '解锁隔室', COMPARTMENT_OPEN: '打开隔室', COMPARTMENT_CLOSE: '关闭隔室', COMPARTMENT_LOCK: '锁闭隔室', COMPARTMENT_ENTER: '进入隔室', COMPARTMENT_EXIT: '退出隔室',
    SAFETY_KEY_INSERT: '插入五防钥匙', SAFETY_KEY_REMOVE: '取出五防钥匙', SAFETY_KEY_TURN: '转动五防钥匙', KEY_EXCHANGE: '交换五防钥匙',
    SAFETY_FAULT_INJECT: '注入五防教学故障', SAFETY_FAULT_CLEAR: '清除已核查教学故障',
    FAULT_INJECT: '注入教学情境',
    FAULT_CHECK: '现场检查',
    FAULT_CLEAR: '排除持续故障',
};
export const CABINET_OP_LABELS: Record<string, string> = {
    DOOR_OPEN: '展开教学柜门', DOOR_CLOSE: '收拢教学柜门',
    KEY_SELECT: '选定钥匙', KEY_ALIGN: '钥匙对位', KEY_RELEASE: '钥匙转至拔出位', KEY_CANCEL: '取消钥匙对位',
    LOCK_PREPARE: '锁牌准备', CANCEL: '取消未完成手势',
    CHARGE_PULL: '下压储能手柄', CHARGE_RETURN: '储能手柄回程', CHARGE_CANCEL: '取消储能行程',
    RACK_INSERT: '插入摇柄', RACK_READY: '摇柄到位', RACK_PULL: '摇柄啮合', RACK_RELEASE: '按下位置释放',
    RACK_TURN: '转动摇柄', RACK_CONFIRM: '核对档位', RACK_ABORT: '取消转动', RACK_REMOVE: '取出摇柄', RACK_STOWED: '摇柄收管',
    METER_NEXT: '仪表下一页', METER_PREV: '仪表上一页', METER_POWER: '切换仪表辅助电源', METER_BATTERY: '设置教学电池', INDICATOR_TEST: '灯检',
};
export const FIELD_LABELS: Record<string, string> = {
    contact: '触头', pos: '位置', spring_energy: '合闸弹簧', trip_state: '脱扣状态',
    protection_indication: '保护指示', tag_LOTO: '锁牌', door: '柜门', keyStage: '钥匙',
    pulled: '储能手柄', strokes: '储能次数', lockPrepared: '锁牌准备', meterPage: '仪表页', '摇架阶段': '摇架阶段',
};
export const VALUE_LABELS: Record<string, string> = {
    CLOSED: '合闸', OPEN: '分闸', CONNECTED: '工作位', TEST: '试验位', DISCONNECTED: '分离位',
    CHARGED: '已储能', DISCHARGED: '未储能', ON: '有', OFF: '无',
    idle: '启用位', seated: '对位', release: '拔出位', TRIPPED: '已脱扣', NORMAL: '正常', blocked: '遮拦',
    IDLE: '空闲', INSERTED: '已插入', PULLING: '啮合中', ENGAGED: '已啮合', RELEASED: '已释放',
    ROTATING: '转动中', POSITION_STOP: '到档', STORED: '已收管', INSERTING: '插入中', RETURNING: '收管中',
};
export interface ReviewChange { field?: string; before?: unknown; after?: unknown }
export const RESULT_LABELS = {
    COMMITTED: '已提交', REJECTED: '已拒绝', DUPLICATE: '重复命令已忽略', NO_CHANGE: '状态无变化',
    CANCELLED: '已取消', ERROR: '系统错误',
} as const;
export type ReviewResultStatus = keyof typeof RESULT_LABELS;
export const describeResult = (op: { status?: string; result?: string; noChange?: boolean }): string => {
    if (op.status && Object.hasOwn(RESULT_LABELS, op.status)) return RESULT_LABELS[op.status as ReviewResultStatus];
    // Explicit legacy fields only; human-readable errors never determine outcome categories.
    if (op.noChange) return RESULT_LABELS.NO_CHANGE;
    return op.result === 'BLOCKED' ? RESULT_LABELS.REJECTED : op.result === 'ALLOWED' ? RESULT_LABELS.COMMITTED : '历史结果未知';
};
export interface ReviewOperation {
    status?: ReviewResultStatus; reasonCode?: string;
    timestamp?: number; simTimeMs?: number; result?: string; noChange?: boolean; denyReason?: string; operator?: string;
    action?: { type?: string; breakerId?: string; deviceId?: string; payload?: unknown };
    changes?: ReviewChange[];
}
export const text = (value: unknown): string => {
    if (value === true) return '是';
    if (value === false) return '否';
    if (value === undefined || value === null || value === '') return '无';
    return VALUE_LABELS[String(value)] ?? String(value);
};
export const fieldValue = (field: string, value: unknown): string => {
    if (field === 'door') return value === true ? '展开' : value === false ? '收拢' : text(value);
    if (field === 'pulled') return value === true ? '下压中' : value === false ? '已回程' : text(value);
    return text(value);
};
export const describeOperation = (op: ReviewOperation): string => {
    const type = op.action?.type ?? '';
    const payload = op.action?.payload;
    const operation = payload && typeof payload === 'object' && 'operation' in payload && typeof payload.operation === 'string' ? payload.operation : undefined;
    if (type === 'CABINET_CONTROL') return (operation && CABINET_OP_LABELS[operation]) || '柜内操作';
    return OP_LABELS[type] ?? (type ? `未知操作（${type}）` : '未提供操作类型');
};



/** Preserve real safety/tool subjects in the common log view rather than labelling every new action as system. */
export function operationTarget(op: ReviewOperation): string {
    const action = op.action;
    if (!action) return '系统';
    const targets = ['breakerId','switchId','atsId','deviceId','isolationDeviceId','earthingDeviceId','compartmentId','toolId','kitId','pointId','earthingPointId','keyId','lockId','exchangeId','targetId','phase']
        .map(key => Reflect.get(action, key)).filter((value): value is string => typeof value === 'string' && value.length > 0);
    return [...new Set(targets)].join(' / ') || '系统';
}
