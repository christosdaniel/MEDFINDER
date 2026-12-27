// Whether this install must update, may update, or is current. Run: node --experimental-strip-types --test mobile/lib/app-update.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, updateState } from './app-update.ts';

test('versions compare part by part', () => {
  assert.equal(compareVersions('1.0.9', '1.0.10'), -1);
  assert.equal(compareVersions('1.2.0', '1.2'), 0);
  assert.equal(compareVersions('2.0.0', '1.9.99'), 1);
  assert.equal(compareVersions('1.0.x', '1.0.0'), 0); // anything unreadable counts as 0
});
test('a newer build is offered, unless "Later" was pressed for that build', () => {
  assert.equal(updateState({ build: 40, version: '1.0.40', latestBuild: 41, minVersion: '1.0.0' }), 'available');
  assert.equal(updateState({ build: 40, version: '1.0.40', latestBuild: 41, minVersion: '1.0.0', laterFor: 41 }), 'none');
  assert.equal(updateState({ build: 40, version: '1.0.40', latestBuild: 42, minVersion: '1.0.0', laterFor: 41 }), 'available');
  assert.equal(updateState({ build: 41, version: '1.0.41', latestBuild: 41, minVersion: '1.0.0' }), 'none');
});
test('below the minimum version an update is required, even after "Later"', () => {
  assert.equal(updateState({ build: 40, version: '1.0.40', latestBuild: 45, minVersion: '1.0.44', laterFor: 45 }), 'required');
  assert.equal(updateState({ build: 44, version: '1.0.44', latestBuild: 45, minVersion: '1.0.44' }), 'available');
});
test('nothing is said when the server sent no release, or the build is local (0)', () => {
  assert.equal(updateState({ build: 40, version: '1.0.40', latestBuild: null, minVersion: '1.0.0' }), 'none');
  assert.equal(updateState({ build: 0, version: '1.0.0', latestBuild: 41, minVersion: '1.0.0' }), 'none');
  assert.equal(updateState({ build: 40, version: '1.0.40', latestBuild: null, minVersion: '1.0.41' }), 'required');
});
