import assert from 'node:assert/strict';
import test from 'node:test';
import { materialityDashboardHref, resolveFluctuationDashboardView } from './dashboard-view';

test('materiality is an explicit view within the dashboard, not the default', () => {
  assert.equal(materialityDashboardHref, '/cost-fluctuation?tab=materialitas');
  assert.deepEqual(resolveFluctuationDashboardView('ADMIN_SYSTEM', undefined), { canEditMateriality: true, showMateriality: false });
  assert.deepEqual(resolveFluctuationDashboardView('ADMIN_SYSTEM', 'materialitas'), { canEditMateriality: true, showMateriality: true });
  assert.equal(resolveFluctuationDashboardView('ADMIN_SYSTEM', ['materialitas', 'unexpected']).showMateriality, false);
});

test('non-admins cannot open materiality administration even with a direct URL', () => {
  for (const role of [undefined, 'STAFF_ACCOUNTING', 'SUPERVISOR_ACCOUNTING', 'USER']) {
    assert.deepEqual(resolveFluctuationDashboardView(role, 'materialitas'), { canEditMateriality: false, showMateriality: false });
  }
});
