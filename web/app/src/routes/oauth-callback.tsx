import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { loginWithOAuth } from '../api/auth';
import { useTranslation } from '../i18n/translation';
import { useAuthStore } from '../stores/auth-store';
import { OutcomeMessageBar, Panel, SCROLLPORT_FILL_CLASS } from '@floway-dev/web-ui';
import { ScrollArea } from '@floway-dev/web-ui/scroll-area';
import { Spinner } from '@floway-dev/web-winui';

export default function OAuthCallback() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { provider = '' } = useParams();
  const [searchParams] = useSearchParams();
  const providerError = searchParams.get('error') ?? '';
  const errorDescription = searchParams.get('error_description');
  const code = searchParams.get('code') ?? '';
  const state = searchParams.get('state') ?? '';
  const syncError = providerError !== ''
    ? (errorDescription !== null && errorDescription !== '' ? errorDescription : providerError)
    : (provider === '' || code === '' || state === '') ? 'auth.oauth.missingCode' : null;
  const [exchangeError, setExchangeError] = useState<string | null>(null);
  const started = useRef(false);
  const error = syncError ?? exchangeError;

  useEffect(() => {
    // Strict Mode runs effects twice in development; the authorization code is
    // single-use, so only the first run may exchange it.
    if (started.current || syncError !== null) return;
    started.current = true;
    void (async () => {
      const result = await loginWithOAuth(provider, code, state);
      if (result.error) {
        setExchangeError(result.error.message || 'auth.oauth.callbackError');
        return;
      }
      useAuthStore.getState().primeFromLogin(result.data);
      void navigate(result.data.user.passwordChangeRequired ? '/change-password' : '/dashboard/playground', { replace: true });
    })();
  }, [code, navigate, provider, state, syncError]);

  return (
    <ScrollArea axes="vertical" className="h-[100dvh]" contentClassName="h-full" noTabIndex>
      <main className={`grid ${SCROLLPORT_FILL_CLASS} place-items-center p-6 max-[520px]:p-4`}>
        <Panel className="w-[min(440px,100%)]">
          {error === null
            ? (
                <div className="flex items-center justify-center gap-3 text-fui-fg2">
                  <Spinner size="tiny" />
                  <span>{t('auth.oauth.completing')}</span>
                </div>
              )
            : (
                <div className="grid gap-4">
                  <OutcomeMessageBar>{t(error)}</OutcomeMessageBar>
                  <a className="text-center" href="/">{t('auth.oauth.backToSignIn')}</a>
                </div>
              )}
        </Panel>
      </main>
    </ScrollArea>
  );
}
