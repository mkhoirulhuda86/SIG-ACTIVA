import test from 'node:test';
import assert from 'node:assert/strict';
import {monthRevision, needsReview, validScope} from './explanations.ts';
const periods=[{period:9,revision:2},{period:10,revision:1},{period:11,revision:3}];
const note={fiscalPeriod:11,explanation:'Test',currentRevision:3,previousRevision:1,revision:1};
test('month revision uses calendar period, not array order',()=>{assert.equal(monthRevision(periods,11),3);assert.equal(monthRevision(periods,1),null);});
test('review required if either month changes',()=>{assert.equal(needsReview(note,periods),false);assert.equal(needsReview(note,[...periods.slice(0,2),{period:11,revision:4}]),true);assert.equal(needsReview(note,periods.filter(p=>p.period!==10)),true);});
test('scope validation',()=>{assert.equal(validScope(2026,'121-301-7008','7403'),true);assert.equal(validScope(2026,'','7403'),false);assert.equal(validScope(2926,'A','B'),false);assert.equal(validScope(2026,' A','B'),false);});
