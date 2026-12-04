import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { clearPwaStorage } from '../pwa/cleanup';

const AuthContext = createContext(null);
export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [farm, setFarm] = useState(null);
  const [role, setRole] = useState(null);
  const [booting, setBooting] = useState(true);
  const [accountLoading, setAccountLoading] = useState(false);
  const [accountError, setAccountError] = useState('');

  const loadAccount = useCallback(async (user) => {
    if (!user) {
      setProfile(null); setFarm(null); setRole(null); setAccountError(''); setAccountLoading(false);
      return;
    }
    setAccountLoading(true);
    const [p, f] = await Promise.all([
      supabase.from('profiles').select('*').eq('id', user.id).maybeSingle(),
      supabase.from('farms').select('*').eq('owner_id', user.id).maybeSingle(),
    ]);
    setProfile(p.data ?? null);
    if (f.data) {
      setFarm(f.data);
      setRole('owner');
      setAccountError(p.error?.message || '');
    } else if (f.error) {
      setFarm(null); setRole(null);
      setAccountError(p.error?.message || f.error.message);
    } else {
      const membership = await supabase.from('farm_members')
        .select('farm_id, role').eq('user_id', user.id).maybeSingle();
      if (membership.error) {
        setFarm(null); setRole(null);
        setAccountError(membership.error.message);
      } else if (!membership.data) {
        setFarm(null); setRole(null);
        setAccountError('We could not find a farm membership for this account.');
      } else {
        const memberFarm = await supabase.from('farms').select('*').eq('id', membership.data.farm_id).maybeSingle();
        setFarm(memberFarm.data ?? null);
        setRole(membership.data.role);
        setAccountError(p.error?.message || memberFarm.error?.message || (!memberFarm.data ? 'The farm for this membership could not be loaded.' : ''));
      }
    }
    setAccountLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      await loadAccount(data.session?.user);
      if (active) setBooting(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        if (s?.user) setAccountLoading(true);
        // Defer: calling Supabase inside this callback can deadlock the auth client.
        setTimeout(() => loadAccount(s?.user), 0);
      }
    });
    return () => { active = false; subscription.unsubscribe(); };
  }, [loadAccount]);

  const value = useMemo(() => ({
    session,
    user: session?.user ?? null,
    profile,
    farm,
    role,
    loading: booting || accountLoading,
    accountError,
    refreshAccount: () => loadAccount(session?.user),
    signIn: (email, password) => supabase.auth.signInWithPassword({ email, password }),
    signUp: ({ email, password, fullName, phone, farmName }) =>
      supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName, phone, farm_name: farmName },
          emailRedirectTo: window.location.origin,
        },
      }),
    signOut: async () => {
      const result = await supabase.auth.signOut();
      await clearPwaStorage();
      return result;
    },
    sendReset: (email) =>
      supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/reset-password` }),
  }), [session, profile, farm, role, booting, accountLoading, accountError, loadAccount]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
