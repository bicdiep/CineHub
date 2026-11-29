import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  adminProfileInput,
  changePasswordInput,
  customerProfileInput,
  distributorProfileInput,
} from './profile.types.js';

const ok = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  assert.equal(schema.safeParse(value).success, true, JSON.stringify(value));
const bad = (schema: { safeParse(v: unknown): { success: boolean } }, value: unknown) =>
  assert.equal(schema.safeParse(value).success, false, JSON.stringify(value));

describe('Profile input schemas (UC03)', () => {
  test('Customer: name, phone and preferred genres', () => {
    ok(customerProfileInput, {
      fullName: ' An ',
      phone: '0912345678',
      preferredGenreIds: ['1', '2'],
    });
    ok(customerProfileInput, { preferredGenreIds: [] }); // clearing every genre is allowed
    ok(customerProfileInput, { fullName: 'Only the name' });
  });

  test('phone must satisfy the database CHECK (0 + 9 digits)', () => {
    for (const phone of ['091234567', '09123456789', '1912345678', '09123 45678', '', 'abcdefghij'])
      bad(customerProfileInput, { phone });
  });

  test('rejects an empty body, a blank name and bad genre ids', () => {
    bad(customerProfileInput, {});
    bad(customerProfileInput, undefined);
    bad(customerProfileInput, { fullName: '   ' });
    bad(customerProfileInput, { preferredGenreIds: ['abc'] });
    bad(customerProfileInput, { preferredGenreIds: ['0'] });
    bad(customerProfileInput, { preferredGenreIds: ['9223372036854775808'] }); // > BIGINT max
    bad(customerProfileInput, { preferredGenreIds: [1] });
    const tooMany = Array.from({ length: 51 }, (_, i) => `${i + 1}`);
    bad(customerProfileInput, { preferredGenreIds: tooMany });
  });

  test('fields outside the role are rejected, not ignored (.strict)', () => {
    for (const extra of [
      { role: 'ADMIN' },
      { status: 'ACTIVE' },
      { email: 'new@example.com' },
      { avatarPath: '../x' },
      { passwordHash: 'x' },
      { taxCode: '0312345678' },
      { companyName: 'Acme' },
      { representativeName: 'Someone' },
    ])
      bad(customerProfileInput, { fullName: 'An', ...extra });
    // UC03 step 2: a Distributor edits Rep Name and Company Phone only.
    for (const extra of [
      { fullName: 'An' },
      { companyName: 'Acme' },
      { taxCode: '0312345678' }, // identity, verified by the Admin
      { email: 'x@example.com' },
      { preferredGenreIds: ['1'] },
    ])
      bad(distributorProfileInput, { representativeName: 'An', ...extra });
    // UC03 step 2: an Administrator edits the Display Name only.
    for (const extra of [{ phone: '0912345678' }, { companyName: 'Acme' }, { role: 'ADMIN' }])
      bad(adminProfileInput, { fullName: 'An', ...extra });
  });

  test('Distributor: representative name and company phone', () => {
    ok(distributorProfileInput, { representativeName: 'Nguyen Van A', phone: '0912345678' });
    ok(distributorProfileInput, { phone: '0912345678' });
    bad(distributorProfileInput, { representativeName: ' ' });
    bad(distributorProfileInput, { representativeName: 'x'.repeat(256) });
    bad(distributorProfileInput, {});
  });

  test('Admin: display name only', () => {
    ok(adminProfileInput, { fullName: 'Administrator' });
    bad(adminProfileInput, {});
    bad(adminProfileInput, { fullName: '  ' });
  });

  test('change password: new password strength (UC01 A2), confirmation must match', () => {
    const base = {
      currentPassword: 'OldPassw0rd!',
      newPassword: 'NewPassw0rd!',
      confirmPassword: 'NewPassw0rd!',
    };
    ok(changePasswordInput, base);
    // UC01 A2 strength: 8+ characters with an uppercase letter, a number and a special character.
    for (const weak of ['newpassw0rd!', 'NEWPASSWORD!', 'NewPassword!', 'NewPassw0rd', 'Aa1!'])
      bad(changePasswordInput, { ...base, newPassword: weak, confirmPassword: weak });
    bad(changePasswordInput, { ...base, currentPassword: '' });
    bad(changePasswordInput, { ...base, newPassword: 'short', confirmPassword: 'short' });
    bad(changePasswordInput, { ...base, confirmPassword: 'Different1' });
    const long = 'é'.repeat(37); // 74 bytes: bcrypt would silently truncate it
    bad(changePasswordInput, { ...base, newPassword: long, confirmPassword: long });
    bad(changePasswordInput, { ...base, extra: 1 });
  });
});
