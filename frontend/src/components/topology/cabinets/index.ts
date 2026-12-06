/**
 * 柜体组件导出
 */

// 共享类型
export * from './types';

// 基类组件
export { BaseCabinet } from './BaseCabinet';

// 辅助组件
export { Label3D } from './Label3D';

// 柜体组件
export { DrawerCabinet } from './DrawerCabinet';
export { CapacitorCabinet } from './CapacitorCabinet';
export { FilterCabinet } from './FilterCabinet';
export { MotorCabinet } from './MotorCabinet';
export { SpareCabinet } from './SpareCabinet';
export { BusPassCabinet } from './BusPassCabinet';
export { ChillerCabinet } from './ChillerCabinet';

// Explicit virtual teaching equipment; no MT32 capability inference.
export { VirtualHVCabinet } from './VirtualHVCabinet';
export type { VirtualHVCabinetProps } from './VirtualHVCabinet';
export { EarthingAssembly3D } from '../EarthingAssembly3D';
export { VoltageTestPoints3D } from '../VoltageTestPoints3D';
export type { Safety3DProps, SafetyPoint3D } from '../../safety/safety3DView';
