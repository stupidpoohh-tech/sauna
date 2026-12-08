/** One writer per editor session. A save resolves only after the newest completed edit. */
export function createSaveQueue<T extends { planId: string | null; session: number; revision: number; savedRevision: number; gestureBase: unknown }>(
  read: () => T,
  persist: (snapshot: T) => Promise<void>,
  acknowledge: (snapshot: T) => void,
) {
  let pending: Promise<boolean> | null = null;
  let pendingSession: number | null = null;
  return function save(): Promise<boolean> {
    const owner = read();
    if (pending) return pendingSession === owner.session ? pending : pending.then(save, save);
    pendingSession = owner.session;
    const run = async () => {
      while (true) {
        const current = read();
        if (!owner.planId || current.planId !== owner.planId || current.session !== owner.session || current.gestureBase) return false;
        if (current.revision === current.savedRevision) return true;
        await persist(current);
        const after = read();
        if (after.planId !== owner.planId || after.session !== owner.session) return false;
        acknowledge(current);
      }
    };
    pending = run().finally(() => { pending = null; });
    return pending;
  };
}
