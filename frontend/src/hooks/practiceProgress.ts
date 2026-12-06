import type { CourseView } from 'lv-switchgear-sim-core';

/** Compatibility projection only; canonical progress belongs to CourseRunner. */
export function practiceProgress(view: Pick<CourseView, 'stepIndex'> | null | undefined): number {
    return view?.stepIndex ?? 0;
}
