import { useEffect } from 'react';

/**
 * UC24 A3: forms that hold changes the user has not saved yet register here, so that "Đăng xuất"
 * (in the header, far away from the form) can warn before the changes are thrown away.
 */
const dirtySources = new Set<string>();

export const hasUnsavedChanges = () => dirtySources.size > 0;

/** Marks `source` as holding unsaved changes while `dirty` is true and the component is mounted. */
export function useUnsavedChanges(source: string, dirty: boolean) {
  useEffect(() => {
    if (dirty) dirtySources.add(source);
    else dirtySources.delete(source);
    return () => {
      dirtySources.delete(source);
    };
  }, [source, dirty]);
}
