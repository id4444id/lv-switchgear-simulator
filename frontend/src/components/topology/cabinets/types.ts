/**
 * 3D 柜体组件共享类型和常量
 */

import type { BreakerState, Action, TeachingVisual } from '../../../types';

// ============ 配色 ============
export const COLORS = {
    cabinet: '#e8e4dc',
    door: '#d8d4cc',
    topStrip: '#1e3a5f',
    breaker: '#2d3748',
    floor: '#228b22',
    buttonRed: '#dc2626',
    buttonGreen: '#16a34a',
    warning: '#fbbf24',
    busbar: '#b87333',
};

// ============ 共享 Props ============
export interface BaseCabinetProps {
    position: [number, number, number];
    deviceId: string;
    isSelected: boolean;
    onClick: () => void;
}

export interface MasterpactCabinetProps extends BaseCabinetProps {
    state: BreakerState;
    cabinetType: 'main' | 'tie' | 'tie_loto' | 'switch' | 'ats' | 'gen';
    isCurrentStep: boolean;
    onAction: (action: Action) => void;
}

export interface DrawerCabinetProps extends BaseCabinetProps {
    drawerCount: number;
    label?: string;
    isCurrentStep?: boolean;
    teachingVisual?: TeachingVisual | null;
}

export interface SimpleCabinetProps extends BaseCabinetProps {
    label?: string;
    isCurrentStep?: boolean;
    teachingVisual?: TeachingVisual | null;
}

export interface ChillerCabinetProps extends SimpleCabinetProps {
    rating?: string;
}
