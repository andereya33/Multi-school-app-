import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  databaseIdFor,
  normalizeUhpab,
  privateRecord,
  publicRecord,
  uhpabKey,
  validateNewSchool,
} from '../school_record.mjs';

describe('UHPAB number', () => {
  it('ignores spaces and case', () => {
    assert.equal(normalizeUhpab('  u 028/mck '), 'U028/MCK');
    assert.equal(uhpabKey('u 028/mck'), 'U028MCK');
  });

  it('treats the same number written differently as one', () => {
    assert.equal(uhpabKey('U-028'), uhpabKey('u028'));
  });
});

describe('validateNewSchool', () => {
  const good = { id: 'rcsn', name: ' Rakai School ', uhpab: 'u028' };

  it('accepts a good school and tidies it', () => {
    const r = validateNewSchool(good);
    assert.ok(r.ok, r.problems.join(' '));
    assert.equal(r.name, 'Rakai School');
    assert.equal(r.uhpab, 'U028');
    assert.equal(databaseIdFor('rcsn'), 'school-rcsn');
  });

  it('refuses bad ids, names and numbers, saying what is wrong', () => {
    assert.equal(validateNewSchool({ ...good, id: 'Rcsn' }).ok, false);
    assert.equal(validateNewSchool({ ...good, id: 'a/b' }).ok, false);
    assert.equal(validateNewSchool({ ...good, id: 'x'.repeat(42) }).ok, false);
    assert.equal(validateNewSchool({ ...good, name: 'ab' }).ok, false);
    assert.equal(validateNewSchool({ ...good, uhpab: '' }).ok, false);
    assert.equal(validateNewSchool({ ...good, uhpab: '--' }).ok, false);
    const r = validateNewSchool({ id: '', name: '', uhpab: '' });
    assert.equal(r.problems.length, 3);
  });
});

describe('records', () => {
  it('keeps registration numbers out of the public record', () => {
    const pub = publicRecord({ name: 'N', database: 'school-n', status: 'awaiting_director' });
    assert.deepEqual(Object.keys(pub).sort(), ['database', 'name', 'status']);
    const priv = privateRecord({ uhpab: 'U028', createdAt: new Date(0) });
    assert.equal(priv.uhpabNumber, 'U028');
    assert.equal(priv.uhpabKey, 'U028');
  });
});
