import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeWorkbookAuditValue } from './workbook-audit-value';

test('accepts Excel precision without treating malformed text as a number',()=>{
  assert.equal(normalizeWorkbookAuditValue('1234.12345678901'),'1234.12345679');
  assert.equal(normalizeWorkbookAuditValue('-0.0000000126'),'-0.00000001');
  assert.equal(normalizeWorkbookAuditValue('1.23456e+3'),'1234.56');
  assert.equal(normalizeWorkbookAuditValue('125.000'),'125');
  assert.equal(normalizeWorkbookAuditValue(null),null);
  assert.equal(normalizeWorkbookAuditValue('1,25'),'1,25');
});
