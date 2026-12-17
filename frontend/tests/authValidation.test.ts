import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROFILE_MSG, validatePassword } from '../src/features/auth/profileValidation.js';
import { hasUnsavedChanges } from '../src/features/auth/unsavedChanges.js';
import { isStrongPassword, MSG, validateRegister } from '../src/features/auth/validation.js';

const valid = {
  fullName: 'Nguyen Van New',
  email: 'khachhang.new01@example.com',
  phone: '0901234567',
  password: 'Test@1234',
  confirmPassword: 'Test@1234',
};
const withPassword = (password: string) => ({ ...valid, password, confirmPassword: password });

test('B001 (TC-UC01-08): each broken strength rule is flagged on the Password field', () => {
  for (const weak of ['Test@12', 'test@1234', 'Test@abcd', 'Test1234'])
    assert.ok(validateRegister(withPassword(weak), false).password, weak);
  assert.equal(validateRegister(withPassword('Test@12'), false).password, MSG.passwordShort);
  for (const weak of ['test@1234', 'Test@abcd', 'Test1234'])
    assert.equal(validateRegister(withPassword(weak), false).password, MSG.passwordWeak, weak);
});

test('B001: a password that follows every rule passes, for Customer and Distributor', () => {
  assert.deepEqual(validateRegister(valid, false), {});
  const distributor = { ...valid, companyName: 'ABC', representativeName: 'B', taxCode: '04-001' };
  assert.deepEqual(validateRegister(distributor, true), {});
});

test('B001: registration and change password use the same strength rule', () => {
  for (const password of [
    'Test@12',
    'test@1234',
    'Test@abcd',
    'Test1234',
    'Test@1234',
    'Ünï@1234',
  ]) {
    const register = validateRegister(withPassword(password), false).password === undefined;
    const change =
      validatePassword({
        currentPassword: 'Other@9999',
        newPassword: password,
        confirmPassword: password,
      }).newPassword === undefined;
    assert.equal(register, change, password);
    assert.equal(register, isStrongPassword(password), password);
  }
  assert.equal(PROFILE_MSG.passwordWeak, MSG.passwordWeak);
});

test('UC24 A3: nothing is unsaved when no form has registered changes', () => {
  assert.equal(hasUnsavedChanges(), false);
});
