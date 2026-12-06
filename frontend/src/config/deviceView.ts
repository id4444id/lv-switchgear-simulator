import type { BreakerState, SwitchState, ATSState } from '../types';

export type ReadingState = 'NO_DISPLAY_POWER' | 'BUS_DE_ENERGIZED' | 'NOT_CONNECTED';
export interface ReadingInput { powered: boolean; busEnergized: boolean | null }
export const READING_TEXT: Record<ReadingState, string> = {
    NO_DISPLAY_POWER: '无显示供电', BUS_DE_ENERGIZED: '一次失电：读数无效', NOT_CONNECTED: '— 未接入测量',
};
/** 当前没有量测模型：一次有电和未知均不生成数值；失电也不是测得零值。 */
export function readingState({ powered, busEnergized }: ReadingInput): ReadingState {
    if (!powered) return 'NO_DISPLAY_POWER';
    return busEnergized === false ? 'BUS_DE_ENERGIZED' : 'NOT_CONNECTED';
}
export function measurementSummary(input: ReadingInput, title: string): string {
    const state = readingState(input);
    return state === 'NO_DISPLAY_POWER' ? READING_TEXT[state] : `${title}\n${READING_TEXT[state]}`;
}

type Contact = 'OPEN' | 'CLOSED';
type Position = 'CONNECTED' | 'TEST' | 'DISCONNECTED';
interface CommonInput {
    /** 只接收内核预检查结果，纯投影不自行运行联锁/课程规则。 */
    closeAllowed?: boolean;
    busEnergized?: boolean | null;
    /** 持续故障来自权威活动故障，不从脱扣指示反推。 */
    faultActive?: boolean | null;
    controlPowerAvailable?: boolean | null;
    displayPower?: boolean | null;
    battery?: 'OK' | 'LOW' | 'ABSENT';
    indicatorTest?: boolean;
    identity?: { title: string; teaching: boolean };
}
interface BreakerInput extends CommonInput { kind: 'ACB_DRAWOUT'; state?: Partial<BreakerState> }
interface SwitchInput extends CommonInput { kind: 'SWITCH_FIXED_ROTARY'; state?: Partial<SwitchState> }
interface AtsInput extends CommonInput { kind: 'ATS_ASCO_BYPASS'; state?: Partial<ATSState> }
interface UnknownInput extends CommonInput { kind: 'UNKNOWN' }
export type DeviceViewInput = BreakerInput | SwitchInput | AtsInput | UnknownInput;
interface CommonView {
    kind: DeviceViewInput['kind'];
    available: boolean;
    contact: Contact | null;
    contactText: string;
    contactMark: string;
    closed: boolean | null;
    busEnergized: boolean | null;
    faultActive: boolean | null;
    controlPowerAvailable: boolean | null;
    displayPower: boolean | null;
    reading: ReadingState | null;
    indication: boolean;
    identity: { title: string; teaching: boolean } | null;
}
export interface BreakerDeviceView extends CommonView {
    kind: 'ACB_DRAWOUT';
    pos?: Position;
    position: string;
    positionEnglish: string;
    positionContacts: { CE: boolean; CT: boolean; CD: boolean } | null;
    primaryEngaged: boolean | null;
    secondaryEngaged: boolean | null;
    charged: boolean;
    chargedKnown: boolean;
    ready: boolean;
    readinessKnown: boolean;
    /** 就绪未满足原因，按机械→规程→联锁顺序；空数组不等于已确认可合。 */
    readyReasons: string[];
    spring: string;
    resetRaised: boolean;
    protection: boolean;
    tag_LOTO?: 'ON' | 'OFF';
}
export interface FixedDeviceView extends CommonView { kind: 'SWITCH_FIXED_ROTARY' }
export interface AtsDeviceView extends CommonView {
    kind: 'ATS_ASCO_BYPASS'; selectedSource: ATSState['selectedSource'] | null; mode: ATSState['mode'] | null; bypassHandle: ATSState['bypassHandle'] | null;
}
export interface UnknownDeviceView extends CommonView { kind: 'UNKNOWN' }
export type DeviceView = BreakerDeviceView | FixedDeviceView | AtsDeviceView | UnknownDeviceView;

export function buildDeviceView(input: BreakerInput): BreakerDeviceView;
export function buildDeviceView(input: SwitchInput): FixedDeviceView;
export function buildDeviceView(input: AtsInput): AtsDeviceView;
export function buildDeviceView(input: UnknownInput): UnknownDeviceView;
export function buildDeviceView(input: DeviceViewInput): DeviceView;
export function buildDeviceView(input: DeviceViewInput): DeviceView {
    const rawContact = input.kind === 'ATS_ASCO_BYPASS' ? input.state?.contacts?.OUTPUT_ISOLATOR
        : input.kind === 'UNKNOWN' ? undefined : input.state?.contact;
    const contact = rawContact === 'OPEN' || rawContact === 'CLOSED' ? rawContact : null;
    const displayPower = input.displayPower ?? null;
    const common: CommonView = {
        kind: input.kind, available: input.kind !== 'UNKNOWN' && !!input.state,
        contact, contactText: contact === 'CLOSED' ? 'I  ON' : contact === 'OPEN' ? 'O  OFF' : '接点未知',
        contactMark: contact === 'CLOSED' ? 'I' : contact === 'OPEN' ? 'O' : '?',
        closed: contact === null ? null : contact === 'CLOSED',
        busEnergized: input.busEnergized ?? null, faultActive: input.faultActive ?? null,
        controlPowerAvailable: input.controlPowerAvailable ?? null, displayPower,
        reading: displayPower === null ? null : readingState({ powered: displayPower, busEnergized: input.busEnergized ?? null }),
        indication: input.indicatorTest === true && (displayPower === true || (input.battery !== undefined && input.battery !== 'ABSENT')),
        identity: input.identity ? { ...input.identity } : null,
    };
    if (input.kind === 'UNKNOWN') return { ...common, kind: 'UNKNOWN' };
    if (input.kind === 'SWITCH_FIXED_ROTARY') return { ...common, kind: input.kind };
    if (input.kind === 'ATS_ASCO_BYPASS') return { ...common, kind: input.kind,
        selectedSource: input.state?.selectedSource ?? null, mode: input.state?.mode ?? null, bypassHandle: input.state?.bypassHandle ?? null };
    const state = input.state;
    const pos = state?.pos;
    const chargedKnown = state?.spring_energy !== undefined || typeof state?.charged === 'boolean';
    // 权威储能字段优先，兼容别名仅用于缺失权威字段的旧快照。
    const charged = state?.spring_energy !== undefined ? state.spring_energy === 'CHARGED' : state?.charged === true;
    const ready = contact === 'OPEN' && charged && state?.trip_state === 'NOT_TRIPPED'
        && state.tag_LOTO !== 'ON' && input.closeAllowed === true;
    const readyReasons: string[] = [];
    if (chargedKnown && !charged) readyReasons.push('合闸弹簧未储能');
    if (!chargedKnown) readyReasons.push('储能状态未知');
    if (contact === 'CLOSED') readyReasons.push('主触头已合闸');
    else if (contact === null) readyReasons.push('主触头状态未知');
    if (state?.trip_state === 'TRIPPED') readyReasons.push('机械脱扣未复位');
    if (state?.tag_LOTO === 'ON') readyReasons.push('已挂牌“禁止合闸”');
    if (pos === 'DISCONNECTED') readyReasons.push('断路器在分离位，一次未接入');
    else if (pos === 'TEST') readyReasons.push('断路器在试验位，一次未接入');
    if (!ready && input.closeAllowed === false && readyReasons.length === 0) readyReasons.push('联锁或课程条件未满足');
    return { ...common, kind: input.kind, ...(pos ? { pos } : {}),
        position: pos ? { CONNECTED: '工作位', TEST: '试验位', DISCONNECTED: '分离位' }[pos] : '位置未知',
        positionEnglish: pos ? { CONNECTED: 'Connected', TEST: 'Test', DISCONNECTED: 'Disconnected' }[pos] : 'Unknown',
        positionContacts: state?.position_contacts ? { ...state.position_contacts } : null,
        primaryEngaged: state?.engagement ? state.engagement.primary_clusters === 'ENGAGED' : null,
        secondaryEngaged: state?.engagement ? state.engagement.secondary_control === 'ENGAGED' : null,
        charged, chargedKnown, ready, readinessKnown: input.closeAllowed !== undefined && chargedKnown && contact !== null && state?.trip_state !== undefined,
        readyReasons,
        spring: !chargedKnown ? '储能未知' : charged ? `CHARGED\n${ready ? 'OK' : 'NOT READY'}` : 'DISCHARGED',
        resetRaised: state?.trip_state === 'TRIPPED', protection: state?.protection_indication === 'TRIPPED',
        ...(state?.tag_LOTO !== undefined ? { tag_LOTO: state.tag_LOTO } : {}),
    };
}

/** 根据实际状态表定位设备种类，不从柜号、外观或缺项猜断路器。 */
export function deviceViewForId(id: string, tables: {
    breakers: Record<string, Partial<BreakerState>>;
    switches: Record<string, Partial<SwitchState>>;
    ats: Record<string, Partial<ATSState>>;
}, context: CommonInput = {}): DeviceView {
    if (tables.breakers[id]) return buildDeviceView({ ...context, kind: 'ACB_DRAWOUT', state: tables.breakers[id] });
    if (tables.switches[id]) return buildDeviceView({ ...context, kind: 'SWITCH_FIXED_ROTARY', state: tables.switches[id] });
    if (tables.ats[id]) return buildDeviceView({ ...context, kind: 'ATS_ASCO_BYPASS', state: tables.ats[id] });
    return buildDeviceView({ ...context, kind: 'UNKNOWN' });
}

/** Generator phases take precedence over legacy running/ready aliases in display. */
export function generatorDisplay(gen: { phase?: string; running: boolean; ready: boolean; failureReason?: string }) {
    switch (gen.phase) {
        case 'STOPPED': return { label: '停机 / 无输出', ready: false };
        case 'STARTING': return { label: '启动中，尚未运行', ready: false };
        case 'RUNNING_NOT_READY': return { label: '运行中，尚未就绪', ready: false };
        case 'READY': return { label: '输出就绪', ready: true };
        case 'FAILED': return { label: `启动失败：${gen.failureReason ?? '教学故障'}`, ready: false };
        default: return { label: gen.ready ? '输出就绪' : gen.running ? '启动中 / 尚未就绪' : '停机 / 无输出', ready: gen.ready };
    }
}
