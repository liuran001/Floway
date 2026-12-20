import { startRegistration } from '@simplewebauthn/browser';
import { useEffect, useState } from 'react';

import {
  deleteOwnPasskey,
  disableTotp,
  enableTotp,
  getOwnSecurity,
  getPasskeyRegistrationOptions,
  setupTotp,
  verifyPasskeyRegistration,
  type SecurityInfo,
} from '../api/auth';
import { useTranslation } from '../i18n/translation';
import { OutcomeMessageBar } from '@floway-dev/web-ui';
import { Button, Field, Input, Text } from '@floway-dev/web-winui';

export function AccountSecuritySection() {
  const { t } = useTranslation();
  const [security, setSecurity] = useState<SecurityInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [disableCode, setDisableCode] = useState('');
  const [showDisable, setShowDisable] = useState(false);
  const [passkeyName, setPasskeyName] = useState('');

  const refresh = async () => {
    const result = await getOwnSecurity();
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setSecurity(result.data);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const beginTotpSetup = () => run(async () => {
    const result = await setupTotp();
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setTotpSetup(result.data);
    setTotpCode('');
    setRecoveryCodes(null);
  });

  const confirmTotpSetup = () => run(async () => {
    const result = await enableTotp(totpCode.trim());
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setRecoveryCodes(result.data.recoveryCodes);
    setTotpSetup(null);
    setTotpCode('');
    await refresh();
  });

  const confirmTotpDisable = () => run(async () => {
    const result = await disableTotp({ code: disableCode.trim() });
    if (result.error) {
      setError(result.error.message);
      return;
    }
    setDisableCode('');
    setShowDisable(false);
    setRecoveryCodes(null);
    await refresh();
  });

  const addPasskey = () => run(async () => {
    const optionsResult = await getPasskeyRegistrationOptions();
    if (optionsResult.error) {
      setError(optionsResult.error.message);
      return;
    }
    const response = await startRegistration({ optionsJSON: optionsResult.data.options as never });
    const verifyResult = await verifyPasskeyRegistration({
      challengeKey: optionsResult.data.challengeKey,
      response,
      ...(passkeyName.trim() ? { name: passkeyName.trim() } : {}),
    });
    if (verifyResult.error) {
      setError(verifyResult.error.message);
      return;
    }
    setPasskeyName('');
    await refresh();
  });

  const removePasskey = (id: number) => run(async () => {
    const result = await deleteOwnPasskey(id);
    if (result.error) {
      setError(result.error.message);
      return;
    }
    await refresh();
  });

  return (
    <div className="grid gap-4">
      {error && <OutcomeMessageBar onDismiss={() => setError(null)}>{error}</OutcomeMessageBar>}

      <div className="grid gap-2 rounded-md border border-fui-stroke1 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="grid gap-1">
            <Text weight="semibold">{t('settings.account.twoFactor.title')}</Text>
            <Text size={200} className="text-fui-fg2">
              {security?.totpEnabled ? t('settings.account.twoFactor.enabled') : t('settings.account.twoFactor.disabled')}
            </Text>
          </div>
          {security?.totpEnabled
            ? (
                <Button disabled={busy} onClick={() => setShowDisable(value => !value)}>
                  {t('settings.account.twoFactor.disable')}
                </Button>
              )
            : (
                <Button appearance="primary" disabled={busy} onClick={() => void beginTotpSetup()}>
                  {t('settings.account.twoFactor.enable')}
                </Button>
              )}
        </div>

        {totpSetup && (
          <div className="grid gap-2 border-t border-fui-stroke1 pt-3">
            <Text size={200}>{t('settings.account.twoFactor.scanHint')}</Text>
            <code className="break-all rounded bg-fui-bg2 p-2 text-fui-fg1">{totpSetup.secret}</code>
            <a className="break-all text-fui-fg2" href={totpSetup.otpauthUrl}>{totpSetup.otpauthUrl}</a>
            <Field label={t('settings.account.twoFactor.code')}>
              <Input value={totpCode} onChange={(_, data) => setTotpCode(data.value)} autoComplete="one-time-code" />
            </Field>
            <Button appearance="primary" disabled={busy} onClick={() => void confirmTotpSetup()}>
              {t('settings.account.twoFactor.confirm')}
            </Button>
          </div>
        )}

        {recoveryCodes && (
          <div className="grid gap-2 border-t border-fui-stroke1 pt-3">
            <Text size={200}>{t('settings.account.twoFactor.recoveryHint')}</Text>
            <div className="grid grid-cols-2 gap-1 font-mono text-fui-fg1">
              {recoveryCodes.map(code => <span key={code}>{code}</span>)}
            </div>
          </div>
        )}

        {showDisable && security?.totpEnabled && (
          <div className="grid gap-2 border-t border-fui-stroke1 pt-3">
            <Field label={t('settings.account.twoFactor.disableCode')}>
              <Input value={disableCode} onChange={(_, data) => setDisableCode(data.value)} autoComplete="one-time-code" />
            </Field>
            <Button disabled={busy} onClick={() => void confirmTotpDisable()}>
              {t('settings.account.twoFactor.confirmDisable')}
            </Button>
          </div>
        )}
      </div>

      <div className="grid gap-2 rounded-md border border-fui-stroke1 p-4">
        <div className="grid gap-1">
          <Text weight="semibold">{t('settings.account.passkeys.title')}</Text>
          <Text size={200} className="text-fui-fg2">{t('settings.account.passkeys.description')}</Text>
        </div>
        {security?.passkeys.length === 0 && (
          <Text size={200} className="text-fui-fg2">{t('settings.account.passkeys.empty')}</Text>
        )}
        {security?.passkeys.map(passkey => (
          <div key={passkey.id} className="flex items-center justify-between gap-3 rounded border border-fui-stroke1 px-3 py-2">
            <div className="grid gap-0.5">
              <Text>{passkey.name}</Text>
              <Text size={200} className="text-fui-fg2">{passkey.createdAt}</Text>
            </div>
            <Button disabled={busy} onClick={() => void removePasskey(passkey.id)}>
              {t('settings.account.passkeys.remove')}
            </Button>
          </div>
        ))}
        <div className="flex items-end gap-2 border-t border-fui-stroke1 pt-3">
          <div className="flex-1">
            <Field label={t('settings.account.passkeys.name')}>
              <Input value={passkeyName} onChange={(_, data) => setPasskeyName(data.value)} placeholder="Passkey" />
            </Field>
          </div>
          <Button appearance="primary" disabled={busy} onClick={() => void addPasskey()}>
            {t('settings.account.passkeys.add')}
          </Button>
        </div>
      </div>
    </div>
  );
}
