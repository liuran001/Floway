import { useEffect } from 'react';
import { redirect } from 'react-router';

import { getOAuthProviders, login as loginWithPassword, loginTwoFactor } from '../api/auth';
import { getSessionToken } from '../auth/session';
import { LoginForm, type LoginActionData } from '../components/login-form';
import { loadPage } from '../page-data';
import { preloadPagesWhenIdle } from '../page-files';
import { useAuthStore } from '../stores/auth-store';
import { usePageData } from '../use-page-data';
import type { Route } from './+types/home';
import { SCROLLPORT_FILL_CLASS } from '@floway-dev/web-ui';
import { ScrollArea } from '@floway-dev/web-ui/scroll-area';

export async function clientLoader({ request }: Pick<Route.ClientLoaderArgs, 'request'>) {
  if (getSessionToken()) throw redirect('/dashboard');
  return await loadPage(request, async () => {
    const providers = await getOAuthProviders();
    return {
      oauthProviders: providers.error ? [] : providers.data.providers,
      // Only keeps the answer from being remembered; password sign-in needs no provider.
      error: providers.error?.message ?? null,
    };
  }, { stored: true });
}

export async function clientAction({
  request,
}: Route.ClientActionArgs): Promise<LoginActionData | Response> {
  const formData = await request.formData();
  const challengeToken = String(formData.get('challengeToken') ?? '');
  if (challengeToken !== '') {
    const code = String(formData.get('code') ?? '').trim();
    const result = await loginTwoFactor({ challengeToken, code });
    if (result.error) {
      const errorCode = typeof result.error.raw === 'object' && result.error.raw !== null && 'code' in result.error.raw
        ? (result.error.raw as { code?: unknown }).code
        : undefined;
      const keepChallenge = errorCode === 'invalid_two_factor_code';
      return {
        ok: false,
        values: { username: '' },
        error: result.error.message || 'auth.login.genericError',
        credentials: keepChallenge,
        ...(keepChallenge ? { requiresTwoFactor: { challengeToken } } : {}),
      };
    }
    useAuthStore.getState().primeFromLogin(result.data);
    throw redirect('/dashboard');
  }

  const username = String(formData.get('username') ?? '').trim();
  const password = String(formData.get('password') ?? '');

  const result = await loginWithPassword({ username, password });
  if (result.error) {
    return {
      ok: false,
      values: { username },
      error: result.error.message || 'auth.login.genericError',
      credentials: result.error.status === 401,
    };
  }
  if ('requiresTwoFactor' in result.data) {
    return {
      ok: false,
      values: { username },
      error: '',
      credentials: false,
      requiresTwoFactor: { challengeToken: result.data.challengeToken },
    };
  }

  useAuthStore.getState().primeFromLogin(result.data);
  throw redirect('/dashboard');
}

export default function Home({ loaderData }: Route.ComponentProps) {
  const { oauthProviders } = usePageData(loaderData);
  // Where signing in leads.
  useEffect(() => preloadPagesWhenIdle('/dashboard'), []);
  return (
    <ScrollArea axes="vertical" className="h-[100dvh]" contentClassName="h-full" noTabIndex>
      <main className={`grid ${SCROLLPORT_FILL_CLASS} place-items-center p-6 max-[520px]:p-4`}>
        <LoginForm oauthProviders={oauthProviders} />
      </main>
    </ScrollArea>
  );
}
