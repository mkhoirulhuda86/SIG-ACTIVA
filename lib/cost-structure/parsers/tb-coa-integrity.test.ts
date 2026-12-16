import assert from 'node:assert/strict';
import test from 'node:test';
import { tbCoaIntegrityBlocker } from './tb-coa-integrity';

const row = (coaCodeRaw: string, rawDataJson: unknown, logicalSourceCode = 'TB') => ({ logicalSourceCode, coaCodeRaw, originalSheetName: 'tb', sourceRowNumber: 9, rawDataJson });

test('blocks old group-code corruption and conflicting full GL', () => {
  assert.match(tbCoaIntegrityBlocker([row('6', { kode: '60000001', 'kode akun': '6' })]) ?? '', /TB_GL_INTEGRITY/);
  assert.match(tbCoaIntegrityBlocker([row('60000002', { KODE: '60000001', 'KODE AKUN': '6' })]) ?? '', /TB_GL_INTEGRITY/);
  assert.match(tbCoaIntegrityBlocker([row('R', {})]) ?? '', /TB_GL_INTEGRITY/);
});
test('preserves valid GL, historical profit marker and non-TB rows', () => {
  assert.equal(tbCoaIntegrityBlocker([
    row('60000001', { kode: '60000001', 'kode akun': '6' }),
    row('50000001', {}),
    row('RGEBNIS*', { kode: 'RGEBNIS*', 'kode akun': 'R' }),
    row('6', {}, 'CC_PROD')
  ]), null);
});
