import { expect, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { SessionSnapshot } from 'lv-switchgear-sim-core';

export interface CatalogEntry { id: string; name: string; file: string; family?: string; publicId?: string; modeOptions: Record<string, boolean> }
export const allCatalog = (JSON.parse(readFileSync(path.resolve('public/data/manifest.json'), 'utf8')) as { scenarios: CatalogEntry[] }).scenarios;
// Preserve the legacy course baseline when explicit five-prevention courses join the manifest.
export const catalog = allCatalog.filter(entry => !sourceScenario(entry).fivePrevention?.enabled && !sourceScenario(entry).diagnostics?.enabled && !sourceScenario(entry).diagnosticCase && !sourceScenario(entry).teachingMeasurements?.enabled);
export const s1Scenario = catalog.find(entry => entry.id === 'S1_T1_MAINT_TO_T2');
if (!s1Scenario) throw new Error('目录缺少必须保留的S1课程');
export function sourceScenario(entry: CatalogEntry) {
    return JSON.parse(readFileSync(path.resolve('public/data', entry.file), 'utf8')) as {
        id: string; diagnostics?: {enabled:boolean}; diagnosticCase?: unknown; teachingMeasurements?: {enabled:boolean}; fivePrevention?: { enabled: boolean }; course: { steps: Array<{ id: string }> };
        scoring: { requiredCheckIds: string[] }; procedure: { steps: Array<{ id: string; title: string }> };
    };
}
export async function openTraining(page: Page, id: string, mode: string) {
    await page.goto(`/training/${id}?mode=${mode}`);
    await expect(page.locator(`.mode-badge.${mode}`)).toBeVisible({ timeout: 30_000 });
    const entry=allCatalog.find(item=>item.id===id), spec=entry ? sourceScenario(entry):undefined;
    if(spec?.diagnosticCase) await expect(page.getByRole('region',{name:'资料解读诊断'})).toBeVisible();
    else if(spec?.teachingMeasurements?.enabled) await expect(page.getByRole('region',{name:'虚拟测量实验室'})).toBeVisible();
    else await expect(page.getByRole('combobox', { name: '选择操作设备' })).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(spec?.diagnosticCase || spec?.teachingMeasurements?.enabled ? 0 : 1);
}
export async function selectDevice(page: Page, deviceId: string) {
    await page.getByRole('combobox', { name: '选择操作设备' }).selectOption(deviceId);
    const inspector = page.getByRole('complementary', { name: '设备操作面板', exact: true });
    await expect(inspector).toHaveAttribute('data-device-id', deviceId);
    return inspector;
}
export async function tab(page: Page, name: '任务' | '监测' | '记录' | '工具') {
    const button = page.getByRole('tab', { name, exact: true });
    await button.click(); await expect(button).toHaveAttribute('aria-selected', 'true');
}
export interface DownloadedReport {
    scenarioId: string; mode: string; complete: boolean; snapshot: SessionSnapshot;
    assessment: { passed: boolean; score: number; failureReasons: string[] };
    objectives: Array<{ id: string; passed: boolean }>;
    checks: Array<{ id: string; valid: boolean }>;
    operations?: import('lv-switchgear-sim-core').OperationLogEntry[];
    safety?: ReturnType<typeof import('../../src/components/safety/safetyReport').projectSafetyReport>;
}
/** Report is read from the user's download control, never from page runtime globals. */
export async function downloadReport(page: Page, info: TestInfo, label: string): Promise<DownloadedReport> {
    await tab(page, '工具');
    const button = page.getByRole('button', { name: '导出完整审查档', exact: true });
    await expect(button).toBeEnabled();
    const pending = page.waitForEvent('download'); await button.click(); const download = await pending;
    const savedPath = info.outputPath(`${label}.json`); await download.saveAs(savedPath);
    const report = JSON.parse(readFileSync(savedPath, 'utf8')) as DownloadedReport;
    expect(report.snapshot).toBeTruthy(); expect(report.assessment).toBeTruthy();
    await info.attach(label, { path: savedPath, contentType: 'application/json' });
    return report;
}
