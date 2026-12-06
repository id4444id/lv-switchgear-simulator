import * as fs from 'fs';
import * as path from 'path';
import type { Action as CoreAction } from '../types';

type Outcome = { ok: true; action: CoreAction } | { ok: false; errorCode: string; message: string };
const ts = require('typescript');
const filename = path.resolve(__dirname, '../../../frontend/src/bridge/actionAdapter.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText;
const adapter: { toCoreAction?: (intent: unknown) => Outcome } = {};
new Function('exports', compiled)(adapter);
const adapt = adapter.toCoreAction!;

describe('UI action boundary', () => {
  test.each([
    [{ type: 'NO_SUCH_ACTION', deviceId: '1AA0' }, 'UNKNOWN_TYPE'],
    [{ type: 'OPEN', deviceId: ' ' }, 'MISSING_DEVICE'],
    [{ type: 'KEY_INSERT', deviceId: '1AA0', payload: { keyId: 42 } }, 'MISSING_PARAM:keyId'],
    [{ type: 'ATS_SET_SOURCE', deviceId: 'ATS', payload: { source: 'NONE' } }, 'MISSING_PARAM:source'],
    [{ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'toString' } }, 'MISSING_PARAM:operation'],
    [{ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'RACK_TURN', amount: Infinity, direction: 'CW' } }, 'MISSING_PARAM:amount'],
    [{ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'METER_POWER', value: 'false' } }, 'MISSING_PARAM:value'],
    [{ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'KEY_SELECT' } }, 'MISSING_PARAM:keyId'],
  ])('rejects malformed input before core execution: %p', (intent, errorCode) => {
    expect(adapt(intent)).toMatchObject({ ok: false, errorCode });
  });
  test('preserves valid cabinet control and explicit action mappings', () => {
    expect(adapt({ type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'RACK_TURN', amount: 30, direction: 'CCW' } }))
      .toEqual({ ok: true, action: { type: 'CABINET_CONTROL', deviceId: '1AA0', payload: { operation: 'RACK_TURN', amount: 30, direction: 'CCW' } } });
    expect(adapt({ type: 'CHARGE', deviceId: '1AA0' })).toEqual({ ok: true, action: { type: 'BREAKER_CHARGE', breakerId: '1AA0' } });
    expect(adapt({ type: 'ATS_SET_SOURCE', deviceId: 'ATS', payload: { source: 'NORMAL' } })).toEqual({ ok: true, action: { type: 'ATS_SET_SOURCE', atsId: 'ATS', requestedSource: 'NORMAL' } });
  });
});
