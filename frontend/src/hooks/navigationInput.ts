/** 输入框获得焦点时，导航快捷键及之前按住的移动状态必须让出控制。 */
export function isEditingTarget(target: EventTarget | null): boolean {
    const element = target as Element | null;
    return !!element?.closest?.('input, textarea, select, button, summary, a[href], [role="button"], [role="tab"], [contenteditable]:not([contenteditable="false"])');
}
export function movementInputAllowed(input: { enabled: boolean; locked: boolean; paused: boolean; editing: boolean }): boolean {
    return input.enabled && input.locked && !input.paused && !input.editing;
}
export function createMovementKeys() { return { forward: false, backward: false, left: false, right: false }; }
export function clearMovementKeys(keys: ReturnType<typeof createMovementKeys>) {
    keys.forward = keys.backward = keys.left = keys.right = false;
}
