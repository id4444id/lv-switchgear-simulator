export { SubstationScene3D } from './SubstationScene3D';

// First-person components
export { FirstPersonController, FirstPersonExitHint, FirstPersonControlsHint } from './FirstPersonController';
export { CabinetInterior3D } from './CabinetInterior3D';
export { BreakerControls3D } from './BreakerControls3D';
export { RackingMechanism3D } from './RackingMechanism3D';

// Split components (P0.2 refactoring)
export { QuadrantRenderer } from './QuadrantRenderer';
export { Busbar } from './BusbarSystem';
export { TieLine3D } from './TieLineSystem';
export { MainsSupplyLine3D } from './MainsSupplySystem';
export { QuadrantLabel, GuideArrow, Floor, Lighting } from './SceneHelpers';

// Cabinet components
export * from './cabinets';

// Cabinet layout configurations (re-export specific items to avoid conflicts)
export {
    T1_CABINETS,
    T2_CABINETS,
    T3_CABINETS,
    T4_CABINETS,
    QUADRANTS,
    getDevicePosition,
    findCabinetConfig,
    isMasterpactCabinet,
    canOpenPanel,
    type CabinetConfig,
} from './cabinetLayouts';
