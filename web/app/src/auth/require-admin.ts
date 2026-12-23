import { useAuthStore } from '../stores/auth-store';

// The remembered account may have gained the right since, so only the gateway's
// own answer turns anyone away.
export const requireAdmin = async (): Promise<boolean> => {
  const { initialize, refresh } = useAuthStore.getState();
  return (await initialize())?.isAdmin === true || (await refresh())?.isAdmin === true;
};
