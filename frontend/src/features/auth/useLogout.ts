import { useCallback, useState } from 'react';
import { useAuth } from './AuthContext.js';
import { hasUnsavedChanges } from './unsavedChanges.js';

/** UC24 texts: main flow step 5, A2 and A3. */
export const LOGOUT_MSG = {
  done: 'Bạn đã đăng xuất.',
  failed: 'Không đăng xuất được. Vui lòng thử lại.',
  unsaved: 'Bạn có thay đổi chưa lưu. Vẫn đăng xuất?',
} as const;

/**
 * UC24 Log Out.
 * - Unsaved changes (A3): `request()` first asks for confirmation (`confirming`); `stay()` keeps
 *   the user where they are with the typed values untouched.
 * - Success (main flow / A1: an already revoked or expired session counts as success): the user
 *   data is cleared, the home page opens as a guest and "Bạn đã đăng xuất." is shown.
 * - Failure (A2, e.g. offline): "Không đăng xuất được. Vui lòng thử lại." and the user stays
 *   signed in.
 */
export function useLogout() {
  const { signOut, showNotice } = useAuth();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    if (busy) return;
    setConfirming(false);
    setBusy(true);
    try {
      await signOut('/');
      showNotice('success', LOGOUT_MSG.done);
    } catch {
      showNotice('error', LOGOUT_MSG.failed);
    } finally {
      setBusy(false);
    }
  }, [busy, signOut, showNotice]);

  const request = useCallback(() => {
    if (hasUnsavedChanges()) setConfirming(true);
    else void run();
  }, [run]);

  const stay = useCallback(() => setConfirming(false), []);

  return { request, confirm: run, stay, confirming, busy };
}
