import { getSimBridge } from '../bridge';
import { getBusForCabinet } from '../config';
import { buildDeviceView, measurementSummary, READING_TEXT } from '../config/deviceView';

/**
 * Micrologic 5.0 E 教学页（11 页）。
 * 页序与分组是教学布局，不是原厂 QuickView 页序；原厂页序未核。
 * 单位口径（逐页）：1 相电流 I（A）· 2 最大电流 Imax（A）· 3 线电压 U（V）·
 * 4 有功功率 P（kW）· 5 无功功率 Q（kvar）· 6 视在功率 S（kVA）· 7 功率因数 PF（无量纲）·
 * 8 电能 E（kWh）· 9 当前状态 · 10 脱扣历史（最近10次）· 11 电池与指示检查。
 * 第 9–11 页是状态、记录与检查页，没有测量单位；第 1–8 页未接入测量时显示“—”，不把缺失值写成 0。
 */
export const METER_PAGES = [
    '相电流 I（A）',
    '最大电流 Imax（A）',
    '线电压 U（V）',
    '有功功率 P（kW）',
    '无功功率 Q（kvar）',
    '视在功率 S（kVA）',
    '功率因数 PF（无量纲）',
    '电能 E（kWh）',
    '当前状态',
    '脱扣历史（最近10次）',
    '电池与指示检查',
] as const;

/** 页眉口径：11 页是教学布局而不是原厂页序（原厂 QuickView 页序未核），避免被当成原厂默认 11 屏。 */
export const METER_LAYOUT_NOTE = '11 页为教学布局，非原厂页序';

export function micrologicView(deviceId: string) {
    const bridge = getSimBridge(), g = bridge.getCabinet(deviceId), b = bridge.getState().breakers[deviceId];
    const trips = bridge.getCoreHistory(deviceId).filter(e => e.result === 'ALLOWED' && !e.noChange && e.action.type === 'BREAKER_TRIP').slice(-10).reverse();
    const powered = g.auxiliaryPower;
    const page = g.meterPage;
    const pageCount = METER_PAGES.length;
    const busId = getBusForCabinet(deviceId);
    const busEnergized = busId ? (bridge.getState().nodes[busId]?.energized ?? null) : null;
    const profile = bridge.getDeviceProfile(deviceId);
    const deviceView = buildDeviceView({ kind: 'ACB_DRAWOUT', state: b, displayPower: powered,
        busEnergized, faultActive: bridge.getDeviceSymptoms(deviceId).length > 0,
        battery: g.battery, indicatorTest: g.indicatorTest,
        identity: profile ? { title: profile.title, teaching: profile.teaching } : undefined });
    const reading = deviceView.reading;
    const summary = !powered ? READING_TEXT.NO_DISPLAY_POWER : page < 8 ? measurementSummary({ powered, busEnergized }, METER_PAGES[page]) : page === 8
        ? `${deviceView.contactText} / ${deviceView.resetRaised ? '待复位' : b ? '未脱扣' : '脱扣状态未知'}`
        : page === 9 ? `最近 ${trips.length} 次\n${trips.length ? '原因未分类' : '无脱扣记录'}` : `电池 ${g.battery === 'OK' ? '正常' : g.battery === 'LOW' ? '低电量' : '未安装'}`;
    return { powered, page, pageNumber: page + 1, pageCount, layoutNote: METER_LAYOUT_NOTE, title: METER_PAGES[page], summary, reading, busEnergized, trips, indication: deviceView.indication, deviceView };
}
