import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanUsername, usernameIdeas, usernameProblem } from '../../packages/shared/src/validation/content.ts';
import { birthDateProblem, toBirthDate } from '../../packages/shared/src/validation/signup.ts';
import { passwordChecks, passwordStrength, validatePassword } from '../../packages/shared/src/validation/auth.ts';

test('usernames follow the same rule everywhere', () => {
  assert.equal(cleanUsername(' @Siva Kumar '), 'sivakumar');
  for (const ok of ['abc', 'siva_kumar10', 'a'.repeat(30)]) assert.equal(usernameProblem(ok), '');
  assert.match(usernameProblem(''), /choose/i);
  assert.match(usernameProblem('ab'), /at least 3/);
  assert.match(usernameProblem('a'.repeat(31)), /30 characters/);
  for (const bad of ['siva.kumar', 'siva-kumar', 'சிவா']) assert.match(usernameProblem(bad.padEnd(4, 'x')), /letters, numbers and underscores/);
});

test('a birth date has to be complete and real', () => {
  assert.equal(toBirthDate({ day: '5', month: '3', year: '1999' }), '1999-03-05');
  assert.equal(toBirthDate({ day: '29', month: '2', year: '2000' }), '2000-02-29');
  for (const [day, month, year] of [['', '3', '1999'], ['5', '', '1999'], ['5', '3', ''], ['31', '4', '1999'], ['29', '2', '1999']]) {
    assert.equal(toBirthDate({ day, month, year }), null);
  }
  assert.match(birthDateProblem({ day: '', month: '', year: '' }), /Enter your date of birth/);
  assert.match(birthDateProblem({ day: '31', month: '2', year: '1999' }), /does not exist/);
});

test('members must be 18 on the day they join', () => {
  const today = new Date(2026, 11, 27);
  assert.equal(birthDateProblem({ day: '27', month: '12', year: '2008' }, today), '');
  assert.match(birthDateProblem({ day: '28', month: '12', year: '2008' }, today), /18 or older/);
  assert.match(birthDateProblem({ day: '1', month: '1', year: '2015' }, today), /18 or older/);
  // Born on 29 February: 18 from 1 March in a year without one.
  const leap = { day: '29', month: '2', year: '2008' };
  assert.match(birthDateProblem(leap, new Date(2026, 1, 28)), /18 or older/);
  assert.equal(birthDateProblem(leap, new Date(2026, 2, 1)), '');
});

test('usernames offered instead of a taken one follow the rules and are new', () => {
  for (const typed of ['sincuser', 'a'.repeat(30), 'siva_', 'abc']) {
    const ideas = usernameIdeas(typed, () => 0.42);
    assert.ok(ideas.length >= 3, typed);
    for (const idea of ideas) {
      assert.equal(usernameProblem(idea), '', idea);
      assert.notEqual(idea, typed);
    }
    assert.equal(new Set(ideas).size, ideas.length);
  }
  assert.deepEqual(usernameIdeas(''), []);
});

test('the password checklist agrees with the password rule', () => {
  for (const password of ['', 'short1A', 'alllowercase1', 'ALLUPPER1', 'NoNumbersHere', 'Goodpass1', 'A much longer Passw0rd!']) {
    assert.equal(passwordChecks(password).every((check) => check.met), validatePassword(password) === null, password);
  }
  assert.equal(passwordStrength('Goodpas'), 'weak');
  assert.equal(passwordStrength('Goodpass1'), 'good');
  assert.equal(passwordStrength('Goodpass1!x'), 'strong');
});
