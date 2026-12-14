import assert from 'node:assert/strict';
import test from 'node:test';
import { closingNavigation, visibleNavigationItems } from '../cost-structure/sidebar-navigation';
import { menuDestinations, searchMenu } from './search';

test('search indexes routed items, including nested links, but not disclosure-only links and duplicates', () => {
  const destinations = menuDestinations([{ label: 'Cost Accounting', items: [
    { label: 'Proses Closing', href: '/cost-structure/cycle', disclosureOnly: true, children: closingNavigation },
    { label: 'Duplicate', href: '/cost-structure/cycle' },
  ] }]);
  const cycle = searchMenu(destinations, 'CLOSING / cycle');
  assert.equal(cycle.length, 3);
  assert.equal(cycle[0].label, 'Proses Cycle');
  assert.equal(cycle[0].trail, 'Cost Accounting › Proses Closing › Update Cycle SAP');
  assert.equal(destinations.filter(item => item.href === '/cost-structure/cycle').length, 1);
  assert.equal(destinations.some(item => item.label === 'Proses Closing'), false);
});

test('uses the sidebar’s role-filtered input and never indexes a hidden destination', () => {
  const forRole = (admin: boolean) => menuDestinations([
    { label: 'Proses Closing', items: visibleNavigationItems(closingNavigation, admin) },
    ...(admin ? [{ label: 'Admin', items: [{ label: 'Desktop Agent', href: '/admin/desktop-agents' }] }] : []),
  ]);
  assert.deepEqual(searchMenu(forRole(false), 'master'), []);
  assert.deepEqual(searchMenu(forRole(false), 'admin'), []);
  assert.equal(searchMenu(forRole(true), 'master').length, 1);
  assert.equal(searchMenu(forRole(true), 'desktop agent')[0].href, '/admin/desktop-agents');
});

test('orders exact and label matches ahead of breadcrumb/path, and supports normalized queries', () => {
  const destinations = menuDestinations([{ label: 'Accrual', items: [
    { label: 'Historis', href: '/accrual/history' },
    { label: 'Açcrual Setup', href: '/settings' },
    { label: 'Accrual', href: '/main' },
  ] }]);
  assert.deepEqual(searchMenu(destinations, ' accrüal ').map(item => item.href), ['/main', '/settings', '/accrual/history']);
  assert.deepEqual(searchMenu(destinations, 'missing'), []);
  assert.deepEqual(searchMenu(destinations, '  '), destinations);
});
