import {useSyncExternalStore} from 'react';
import {getInspectionFocus,subscribeInspectionFocus} from './inspectionFocusStore';
export {selectInspectionFocus,clearInspectionFocus} from './inspectionFocusStore';
export type {InspectionFocus} from './inspectionFocusStore';
export function useInspectionFocus(){return useSyncExternalStore(subscribeInspectionFocus,getInspectionFocus,()=>null);}
