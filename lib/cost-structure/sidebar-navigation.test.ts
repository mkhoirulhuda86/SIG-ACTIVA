import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import {
  closingMenu,
  closingNavigation,
  isCostWorkspacePath,
  costStructureNavigation,
  navigationContainsPath,
  navigationPathMatches,
  openNavigationIds,
  visibleNavigationItems,
} from './sidebar-navigation';

const expectedRoutes = [
  '/cost-structure',
  '/cost-structure/upload',
  '/cost-structure/monthly',
  '/cost-structure/cycle',
  '/cost-structure/cycle/history',
  '/cost-structure/cycle/master',
  '/cost-fluctuation',
  '/cost-fluctuation/commentary',
  '/cost-fluctuation/review',
  '/cost-fluctuation/readiness',
];

function routes(items: typeof costStructureNavigation): string[] {
  return items.flatMap((item) => [item.href, ...(item.children ? routes(item.children) : [])]).filter(Boolean) as string[];
}

test('navigation retains every Cost Structure, Proses Closing, and fluctuation route', () => {
  assert.deepEqual([...routes(costStructureNavigation), ...routes(closingNavigation)].sort(), expectedRoutes.sort());
});

test('analysis pages activate and expand both navigation levels', () => {
  const pathname = '/cost-fluctuation/commentary';
  assert.equal(navigationContainsPath({ id: 'cost', label: 'Cost', children: costStructureNavigation }, pathname), true);
  assert.deepEqual(openNavigationIds(costStructureNavigation, pathname), ['cost-analysis-review']);
});

test('dynamic upload detail keeps Upload & Proses active without activating dashboard root', () => {
  const pathname = '/cost-structure/upload/6';
  assert.equal(navigationPathMatches('/cost-structure/upload', pathname), true);
  assert.equal(navigationPathMatches('/cost-structure', pathname), false);
  assert.equal(navigationContainsPath(costStructureNavigation.find((item) => item.id === 'cost-upload')!, pathname), true);
});

test('Raw SAP upload and its unused engine are retired while historic migrations remain', () => {
  assert.equal(openNavigationIds(costStructureNavigation, '/cost-structure/raw-v2/upload').length, 0);
  for (const dir of ['app/cost-structure/raw-v2','app/api/cost-structure/raw-v2','lib/cost-structure/raw-v2']) {
    assert.equal(existsSync(dir), false, dir);
  }
  assert.equal(existsSync('prisma/migrations/20260904120000_add_cost_raw_v2_skeleton/migration.sql'), true);
});

test('Update Cycle SAP leaves Cost Structure and retains the same routes in Proses Closing', () => {
  const cycleRoutes = ['/cost-structure/cycle', '/cost-structure/cycle/history', '/cost-structure/cycle/master'];
  assert.deepEqual(routes(closingNavigation), cycleRoutes);
  assert.equal(closingMenu.group, 'Cost Accounting');
  assert.equal(closingMenu.label, 'Proses Closing');
  assert.deepEqual(closingNavigation.map(item=>item.label), ['Update Cycle SAP']);
  for (const path of cycleRoutes) {
    assert.equal(costStructureNavigation.some(item => navigationContainsPath(item, path)), false);
    assert.equal(closingNavigation.filter(item => navigationContainsPath(item, path)).length, 1);
    assert.deepEqual(openNavigationIds(closingNavigation, path), ['closing-update-cycle']);
  }
});

test('Proses Closing preserves admin-only Master CC & Reference visibility', () => {
  assert.deepEqual(routes(visibleNavigationItems(closingNavigation, false)), ['/cost-structure/cycle', '/cost-structure/cycle/history']);
  assert.equal(routes(visibleNavigationItems(closingNavigation, true)).includes('/cost-structure/cycle/master'), true);
});

test('one Cost Structure sidebar entry follows all internal tabs without claiming Proses Closing or OI/EXP',()=>{
  for(const p of ['/cost-structure','/cost-fluctuation','/cost-fluctuation/review','/cost-structure/upload','/cost-structure/upload/7']) assert.equal(isCostWorkspacePath(p),true,p);
  for(const p of ['/cost-structure/cycle','/cost-structure/cycle/master','/fluktuasi-oi']) assert.equal(isCostWorkspacePath(p),false,p);
});
