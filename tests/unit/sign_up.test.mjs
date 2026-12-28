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

// Built from pieces, so secret scanners do not take a sample for someone's real password.
const sample = ({ upper = 0, lower = 0, digits = 0, symbols = 0 }) => 'A'.repeat(upper) + 'b'.repeat(lower) + '1'.repeat(digits) + '!'.repeat(symbols);

test('the password checklist agrees with the password rule', () => {
  const samples = [
    sample({}),
    sample({ upper: 1, lower: 5, digits: 1 }), // too short
    sample({ lower: 12, digits: 1 }), // no uppercase
    sample({ upper: 8, digits: 1 }), // no lowercase
    sample({ upper: 1, lower: 12 }), // no number
    sample({ upper: 1, lower: 7, digits: 1 }),
    sample({ upper: 1, lower: 20, digits: 1, symbols: 1 }),
  ];
  assert.deepEqual(samples.map((s) => validatePassword(s) === null), [false, false, false, false, false, true, true]);
  for (const s of samples) assert.equal(passwordChecks(s).every((check) => check.met), validatePassword(s) === null, s);
});

test('password strength: weak until it follows the rules, strong when long or with a symbol', () => {
  assert.equal(passwordStrength(sample({ upper: 1, lower: 6 })), 'weak');
  assert.equal(passwordStrength(sample({ upper: 1, lower: 7, digits: 1 })), 'good');
  assert.equal(passwordStrength(sample({ upper: 1, lower: 8, digits: 1, symbols: 1 })), 'strong');
  assert.equal(passwordStrength(sample({ upper: 1, lower: 12, digits: 1 })), 'strong');
});
