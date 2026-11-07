import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { changeActiveChild, loadActiveChild, signedInUid, type ActiveChildResult } from './childProfiles';

export type ActiveChildState = ActiveChildResult | { status: 'loading' } | { status: 'error' } | { status: 'signedOut' };
type ActiveChildContextValue = {
  state: ActiveChildState;
  refresh: () => Promise<void>;
  selectChild: (childId: string) => Promise<void>;
};
const Context = createContext<ActiveChildContextValue | null>(null);

export function ActiveChildProvider({ children, uid }: { children: React.ReactNode; uid: string }) {
  const [state, setState] = useState<ActiveChildState>({ status: 'loading' });
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const current = ++request.current;
    setState({ status: 'loading' });
    try {
      if (signedInUid() !== uid) {
        if (current === request.current) setState({ status: 'signedOut' });
        return;
      }
      const result = await loadActiveChild();
      if (current === request.current && signedInUid() === uid) setState(result);
    } catch {
      if (current !== request.current) return;
      try { setState(signedInUid() === uid ? { status: 'error' } : { status: 'signedOut' }); }
      catch { setState({ status: 'signedOut' }); }
    }
  }, [uid]);

  const selectChild = useCallback(async (childId: string) => {
    await changeActiveChild(childId);
    await refresh();
  }, [refresh]);

  useEffect(() => {
    void refresh();
    return () => { request.current++; };
  }, [refresh]);

  return <Context.Provider value={{ state, refresh, selectChild }}>{children}</Context.Provider>;
}

export function useActiveChild(): ActiveChildContextValue {
  const value = useContext(Context);
  if (!value) throw new Error('ActiveChildProvider is required.');
  return value;
}
