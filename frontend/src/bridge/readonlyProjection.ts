/** Share equal JSON subtrees without serializing the complete state. All published nodes are frozen. */
export function shareReadonly<T>(previous: T | undefined, next: T): T {
    if (Object.is(previous, next)) return next;
    if (!next || typeof next !== 'object') return next;
    const old = previous && typeof previous === 'object' ? previous : undefined;
    const keys = Object.keys(next);
    let same = !!old && Array.isArray(old) === Array.isArray(next) && Object.keys(old).length === keys.length;
    const result: Record<string, unknown> | unknown[] = Array.isArray(next) ? [] : {};
    for (const key of keys) {
        const oldValue = old && Object.prototype.hasOwnProperty.call(old, key) ? Reflect.get(old, key) : undefined;
        const value = shareReadonly(oldValue, Reflect.get(next, key));
        Object.defineProperty(result, key, { value, enumerable: true, configurable: true, writable: true });
        if (!old || !Object.prototype.hasOwnProperty.call(old, key) || !Object.is(oldValue, value)) same = false;
    }
    return same ? previous! : Object.freeze(result) as T;
}
