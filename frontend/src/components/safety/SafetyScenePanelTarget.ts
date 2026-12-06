import { createContext, type RefObject } from 'react';
/** The owner clears this ref on host unmount; ContextBridge must not retain a raw DOM destination. */
export const SafetyScenePanelTarget = createContext<RefObject<HTMLElement> | null>(null);
