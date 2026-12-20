import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';

import { loginTwoFactor, loginWithOAuth } from '../api/auth';
import { useTranslation } from '../i18n/translation';
import { useAuthStore } from '../stores/auth-store';
import { CONTROL_ROW_CLASS, Input, OutcomeMessageBar, Panel, SCROLLPORT_FILL_CLASS } from '@floway-dev/web-ui';
import { ScrollArea } from '@floway-dev/web-ui/scroll-area';
import { Button, Field, Spinner } from '@floway-dev/web-winui';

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
  const [twoFactorToken, setTwoFactorToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [totpError, setTotpError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);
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
      if ('requiresTwoFactor' in result.data) {
        setTwoFactorToken(result.data.challengeToken);
        return;
      }
      useAuthStore.getState().primeFromLogin(result.data);
      void navigate(result.data.user.passwordChangeRequired ? '/change-password' : '/dashboard/playground', { replace: true });
    })();
  }, [code, navigate, provider, state, syncError]);

  const submitTwoFactor = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (verifying || twoFactorToken === null) return;
    const trimmed = totpCode.trim();
    if (trimmed === '') {
      setTotpError('auth.login.totpRequired');
      return;
    }
    setVerifying(true);
    setTotpError(null);
    void (async () => {
      try {
        const result = await loginTwoFactor({ challengeToken: twoFactorToken, code: trimmed });
        if (result.error) {
          const errorCode = typeof result.error.raw === 'object' && result.error.raw !== null && 'code' in result.error.raw
            ? (result.error.raw as { code?: unknown }).code
            : undefined;
          if (errorCode === 'invalid_two_factor_code') {
            setTotpError(result.error.message || 'auth.login.genericError');
          } else {
            setTwoFactorToken(null);
            setExchangeError(result.error.message || 'auth.oauth.callbackError');
          }
          return;
        }
        useAuthStore.getState().primeFromLogin(result.data);
        void navigate(result.data.user.passwordChangeRequired ? '/change-password' : '/dashboard/playground', { replace: true });
      } finally {
        setVerifying(false);
      }
    })();
  };

  return (
    <ScrollArea axes="vertical" className="h-[100dvh]" contentClassName="h-full" noTabIndex>
      <main className={`grid ${SCROLLPORT_FILL_CLASS} place-items-center p-6 max-[520px]:p-4`}>
        <Panel className="w-[min(440px,100%)]">
          {twoFactorToken !== null
            ? (
                <form className="grid gap-5" onSubmit={submitTwoFactor}>
                  <p className="m-0 text-fui-base200 leading-[var(--lineHeightBase300)] text-fui-fg2">
                    {t('auth.login.totpHint')}
                  </p>
                  <Field
                    label={t('auth.login.totpCode')}
                    validationMessage={totpError === null ? undefined : t(totpError)}
                    validationState={totpError === null ? 'none' : 'error'}
                  >
                    <Input
                      autoComplete="one-time-code"
                      autoFocus
                      disabled={verifying}
                      name="code"
                      onChange={(_, data) => setTotpCode(data.value)}
                      value={totpCode}
                    />
                  </Field>
                  <Button
                    appearance="primary"
                    className={`w-full ${CONTROL_ROW_CLASS}`}
                    disabledFocusable={verifying}
                    type="submit"
                  >
                    {t('auth.login.verify')}
                  </Button>
                  <a className="text-center" href="/">{t('auth.oauth.backToSignIn')}</a>
                </form>
              )
            : error === null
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
