import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = fileURLToPath(new URL('../../../', import.meta.url));
const historicalEvidenceRoot = path.join(repositoryRoot, 'docs/diagnostic-evidence');

/** Output paths only: archive/config/source reads must retain their original paths.
 * Dedicated legacy overrides take precedence. UI_EVIDENCE_ROOT is repository-relative
 * (or absolute); historical batch subdirectories remain distinct beneath it.
 */
export function evidencePath(defaultPath: string, explicitOverride?: string): string {
    if (explicitOverride !== undefined) return path.resolve(explicitOverride);
    const original = path.resolve(defaultPath);
    const outputRoot = process.env.UI_EVIDENCE_ROOT;
    if (!outputRoot) return original;
    const historicalRelative = path.relative(historicalEvidenceRoot, original);
    const relative = historicalRelative.startsWith(`..${path.sep}`) || path.isAbsolute(historicalRelative)
        ? path.relative(repositoryRoot, original)
        : historicalRelative;
    if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error(`Evidence output must remain within the repository: ${defaultPath}`);
    }
    const output = path.resolve(repositoryRoot, outputRoot, relative);
    mkdirSync(path.dirname(output), { recursive: true });
    return output;
}
