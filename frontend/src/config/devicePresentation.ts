import { getSimBridge } from '../bridge';
import { projectDevicePresentation } from './deviceEvidence';

/** UI adapter: values, identity and evidence come from the effective definition. */
export function devicePresentation(deviceId: string) {
    return projectDevicePresentation(getSimBridge().getDeviceProfile(deviceId));
}
