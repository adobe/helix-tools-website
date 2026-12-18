/* eslint-env node */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  teamEntries, teamDiff, syncRows, sheetRows, withRows,
} from '../../../tools/user-admin/team.js';

describe('user-admin:team.js', () => {
  const inherited = (org, profileUsers) => ({ org, profile: { name: 'default', users: profileUsers } });

  it('collects site, org and profile users once, without technical accounts', () => {
    const entries = teamEntries(
      [{ email: 'A@example.com' }, { email: 'bot@techacct.adobe.com' }],
      inherited([{ email: 'a@example.com' }, { email: '*@example.com' }], [{ email: '0123456789abcdef01234567/authors' }]),
    );
    assert.deepEqual(entries, ['A@example.com', '*@example.com', '0123456789abcdef01234567/authors']);
  });

  it('returns null when org or profile users could not be read', () => {
    assert.equal(teamEntries([], inherited(null, [])), null);
    assert.equal(teamEntries([], inherited([], null)), null);
  });

  it('adds missing entries and removes every row without access, hand-added ones included', () => {
    const rows = [
      { entry: 'keep@example.com' },
      { entry: 'gone@example.com', source: 'permissions' },
      { entry: 'manual@example.com', source: 'manual' },
      { entry: '' },
    ];
    const entries = ['KEEP@example.com', 'new@example.com'];
    assert.deepEqual(teamDiff(rows, entries), {
      add: ['new@example.com'], remove: ['gone@example.com', 'manual@example.com'],
    });
    assert.deepEqual(syncRows(entries), [{ entry: 'KEEP@example.com' }, { entry: 'new@example.com' }]);
  });

  it('creates a single sheet and keeps the shape of an existing one', () => {
    const rows = [{ entry: 'a@example.com' }];
    assert.deepEqual(withRows(null, rows), {
      total: 1, limit: 1, offset: 0, data: rows, ':sheetname': 'data', ':type': 'sheet',
    });

    const multi = {
      ':names': ['team', 'notes'], ':type': 'multi-sheet', team: { data: [] }, notes: { data: [{ x: 1 }] },
    };
    const updated = withRows(multi, rows);
    assert.deepEqual(sheetRows(updated), rows);
    assert.deepEqual(updated.notes, multi.notes);
  });
});
