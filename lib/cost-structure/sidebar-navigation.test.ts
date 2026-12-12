import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import {
  closingNavigation,
  costStructureAdminNavigation,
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
  '/cost-fluctuation/materiality-rules',
];

function routes(items: typeof costStructureNavigation): string[] {
  return items.flatMap((item) => [item.href, ...(item.children ? routes(item.children) : [])]).filter(Boolean) as string[];
}

test('navigation retains every Cost Structure, Proses Closing, and fluctuation route', () => {
  assert.deepEqual([...routes(costStructureNavigation), ...routes(closingNavigation), ...routes(costStructureAdminNavigation)].sort(), expectedRoutes.sort());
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

test('Materiality Rules is hidden from non-admin navigation and visible to admins', () => {
  assert.deepEqual(visibleNavigationItems(costStructureAdminNavigation, false), []);
  assert.deepEqual(routes(visibleNavigationItems(costStructureAdminNavigation, true)), ['/cost-fluctuation/materiality-rules']);
});

test('Update Cycle SAP leaves Cost Structure and retains the same routes in Proses Closing', () => {
  const cycleRoutes = ['/cost-structure/cycle', '/cost-structure/cycle/history', '/cost-structure/cycle/master'];
  assert.deepEqual(routes(closingNavigation), cycleRoutes);
  for (const path of cycleRoutes) {
    assert.equal(costStructureNavigation.some(item => navigationContainsPath(item, path)), false);
    assert.equal(closingNavigation.filter(item => navigationContainsPath(item, path)).length, 1);
  }
});

test('Proses Closing preserves admin-only Master CC & Reference visibility', () => {
  assert.deepEqual(routes(visibleNavigationItems(closingNavigation, false)), ['/cost-structure/cycle', '/cost-structure/cycle/history']);
  assert.equal(routes(visibleNavigationItems(closingNavigation, true)).includes('/cost-structure/cycle/master'), true);
});
