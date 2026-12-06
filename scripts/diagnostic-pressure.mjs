#!/usr/bin/env node
// Build first: npm run build --prefix sim-core
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { performance } from 'node:perf_hooks';
const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { ConfigLoader } = require(path.join(root, 'sim-core/dist/config/ConfigLoader.js'));
const { ScenarioRunner } = require(path.join(root, 'sim-core/dist/engine/ScenarioRunner.js'));
const { TrainingSession } = require(path.join(root, 'sim-core/dist/engine/TrainingSession.js'));
const { ManualClock, SessionClock } = require(path.join(root, 'sim-core/dist/engine/SimulationClock.js'));
const { configDigest } = require(path.join(root, 'sim-core/dist/config/ConfigProvider.js'));
const args = Object.fromEntries(process.argv.slice(2).map(arg => { const [key, value] = arg.replace(/^--/, '').split('='); return [key, value]; }));
const total = Number(args.observations ?? 10000), segmentSize = Number(args.segment ?? 10000), sessionCount = Number(args.sessions ?? 100), advanceMs=Number(args['advance-ms']??1);
if(!Number.isSafeInteger(advanceMs)||advanceMs<0)throw Error('advance-ms must be nonnegative integer');
if (![total, segmentSize, sessionCount].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('positive integer observations/segment/sessions required');
const output = path.resolve(root, args.output ?? 'docs/diagnostic-evidence/batch-b-pressure/result.json');
const bundle = new ConfigLoader(path.join(root, 'sim-core/config-data')).loadBundle('DX10_DYNAMIC_NORMAL');
fs.mkdirSync(path.dirname(output),{recursive:true}); fs.writeFileSync(output+'.bundle.json',JSON.stringify(bundle));
const originalLog = console.log; console.log = () => {};
const memory = () => { const m = process.memoryUsage(); return { rss: m.rss, heapUsed: m.heapUsed, heapTotal: m.heapTotal, external: m.external }; };
const gcSupported = typeof global.gc === 'function';
if (gcSupported) global.gc();
const baseline = memory(), started = performance.now(), segments = [], progressSamples = [];
let accepted = 0, events = 0, evidence = 0, observations = 0, maxSnapshotBytes = 0, peak = { ...baseline };
let lifecycleCancelled = 0, lateCallbacks = 0;
try {
  for (let i = 0; i < sessionCount; i++) {
    const clock = new SessionClock(0), session = new TrainingSession({ ...bundle, clock, mode: 'practice' }, `pressure-lifecycle-${i}`);
    session.start();
    session.runner.startGenerator(10000);
    clock.schedule(20000, () => lateCallbacks++);
    if (!clock.pendingCount()) throw new Error('lifecycle fixture failed to schedule');
    session.destroy();
    if (clock.pendingCount() !== 0) throw new Error('destroy leaked scheduled tasks');
    lifecycleCancelled++;
  }
  for (let offset = 0; offset < total; offset += segmentSize) {
    const count = Math.min(segmentSize, total - offset), start = performance.now();
    const clock=new ManualClock();
    const runner = new ScenarioRunner({ ...bundle, clock, mode: 'practice' });
    try {
      for (let i = 0; i < count; i++) {
        const diagnosticInput = { kind: 'DIAGNOSTIC', operation: 'OBSERVE', commandId: `pressure-${offset + i}`, request: { targetId: '1AA0', pointId: '1AA0:position', checkItem: 'position' } };
        const result = runner.dispatchInput(i % 2 ? {kind:'TEACHING_OBSERVE', pointId:'DX10:A', commandId:`pressure-teaching-${offset+i}`} : diagnosticInput);
        if (!result.success) throw new Error(`observation rejected: ${result.message}`);
        accepted++; clock.advance(advanceMs);
        if (accepted % 1000 === 0) { const current = memory(); for(const key of Object.keys(peak)) peak[key] = Math.max(peak[key], current[key]); progressSamples.push({inputs:accepted,elapsedMs:performance.now()-started,memory:current}); process.stderr.write(`single-session inputs ${accepted}/${total} heap=${current.heapUsed} elapsedMs=${Math.round(performance.now()-started)}\n`); }
      }
      const snapshot = runner.exportSession();
      const bytes = Buffer.byteLength(JSON.stringify(snapshot));
      const teachingSnapshot = snapshot.teachingMeasurements ?? snapshot.teachingMeasurement;
      const counts = { teachingSamples: teachingSnapshot ? Object.values(teachingSnapshot.histories ?? {}).reduce((sum, rows) => sum + (Array.isArray(rows) ? rows.length : 0), 0) : null, events: snapshot.events.length, evidence: snapshot.diagnostic.diagnostic.evidence.length, observations: snapshot.diagnostic.measurements.observations.length };
      if (counts.evidence !== Math.ceil(count / 2) || counts.observations !== Math.ceil(count / 2)) throw new Error('required evidence lost');
      if (runner.getDiagnosticView('1AA0').progress.verified) throw new Error('observations alone falsely VERIFIED');
      events += counts.events; evidence += counts.evidence; observations += counts.observations;
      maxSnapshotBytes = Math.max(maxSnapshotBytes, bytes);
      const current = memory(); for (const key of Object.keys(peak)) peak[key] = Math.max(peak[key], current[key]);
      fs.mkdirSync(path.dirname(output), {recursive:true}); fs.writeFileSync(output+'.snapshot.json',JSON.stringify(snapshot));
      fs.writeFileSync(output+'.restore.json',JSON.stringify({scenarioId:bundle.scenario.id,mode:'practice',snapshot,storagePolicy:{completeFileBytes:128*1024*1024,historyPolicy:'PRESERVE_ALL'}}));
      fs.writeFileSync(output+'.progress.json',JSON.stringify({accepted,counts,snapshotBytes:bytes,elapsedMs:performance.now()-started,memory:memory(),progressSamples,lifecycleCancelled},null,2));
      const restored = new ScenarioRunner({...bundle,clock:new ManualClock(),mode:'practice'});
      try { restored.restoreSession(snapshot); if(!isDeepStrictEqual({...restored.getState(),timestamp:0},{...runner.getState(),timestamp:0})) throw Error('restore mismatch'); } finally {restored.stop();}
      segments.push({ restored:true, offset, count, ...counts, elapsedMs: performance.now() - start, snapshotBytes: bytes, memory: current, checkpoint: runner.getCheckpointStats() });
    } finally { runner.stop(); }
    if (gcSupported) global.gc();
    process.stderr.write(`observations ${Math.min(offset + count, total)}/${total}\n`);
  }
} finally { console.log = originalLog; }
if (gcSupported) global.gc();
const report = { platform:process.platform, arch:process.arch, environment:{NODE_ENV:process.env.NODE_ENV??null}, generatedAt: new Date().toISOString(), node: process.version, argv: process.execArgv, gcSupported, parameters: { total, segmentSize, sessionCount, advanceMs }, configurationDigest: configDigest(bundle), elapsedMs: performance.now() - started, accepted, events, evidence, observations, maxSnapshotBytes, memory: { baseline, peakSampled: peak, after: memory() }, lifecycle: { destroyed: lifecycleCancelled, pendingAfterDestroy: 0, lateCallbacksObserved: lateCallbacks, callbackProbe: 'No artificial clock advancement in script; 100-session fake-timer test advances 30s after destroy', subscriptionRelease: 'NOT_IMPLEMENTED: TrainingSession has callback only; Bridge listeners not owned by session' }, retention: { status: 'ADMISSION_LIMIT_KEEP_ALL', detail: 'Single long session, alternating real DIAGNOSTIC/TEACHING_OBSERVE. Evidence retained intact. Limits: engine observation/evidence 12000, diagnosis 4000; teaching history 12000; session stops new observation at 22000 and audit at 24000 with reserved disposition space. No history eviction.' }, progressSamples, segments };
fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ output, accepted, elapsedMs: report.elapsedMs, retention: report.retention.status, gcSupported }));
