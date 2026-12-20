import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { redirect, useFetcher, useNavigate } from 'react-router';
import { z } from 'zod';

import { changeOwnPassword } from '../api/auth';
import { getSessionToken } from '../auth/session';
import { useTranslation } from '../i18n/translation';
import { useAuthStore } from '../stores/auth-store';
import type { Route } from './+types/change-password';
import { Input, OutcomeMessageBar, Panel, SCROLLPORT_FILL_CLASS } from '@floway-dev/web-ui';
import { ScrollArea } from '@floway-dev/web-ui/scroll-area';
import { Button, Field } from '@floway-dev/web-winui';

export async function clientLoader() {
  if (!getSessionToken()) throw redirect('/');
  const user = await useAuthStore.getState().refresh();
  if (!user) throw redirect('/');
  if (!user.passwordChangeRequired) throw redirect('/dashboard/playground');
  return null;
}

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'auth.changePassword.required').max(1024, 'common.validation.passwordMax'),
    newPassword: z.string().min(1, 'auth.changePassword.required').max(1024, 'common.validation.passwordMax'),
    confirmPassword: z.string(),
  })
  .refine(values => values.newPassword !== values.currentPassword, {
    message: 'auth.changePassword.sameAsCurrent',
    path: ['newPassword'],
  })
  .refine(values => values.newPassword === values.confirmPassword, {
    message: 'auth.changePassword.mismatch',
    path: ['confirmPassword'],
  });

type PasswordFormValues = z.infer<typeof passwordSchema>;

type ChangePasswordActionData = { ok: true } | { ok: false; error: string };

export async function clientAction({ request }: Route.ClientActionArgs): Promise<ChangePasswordActionData> {
  const formData = await request.formData();
  const result = await changeOwnPassword({
    currentPassword: String(formData.get('currentPassword') ?? ''),
    newPassword: String(formData.get('newPassword') ?? ''),
  });
  if (result.error) return { ok: false, error: result.error.message || 'Unable to change password.' };
  return { ok: true };
}

export default function ChangePassword() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const fetcher = useFetcher<ChangePasswordActionData>();
  const [signingOut, setSigningOut] = useState(false);
  const saving = fetcher.state !== 'idle' || signingOut;
  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<PasswordFormValues>({
    resolver: zodResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  useEffect(() => {
    if (!fetcher.data?.ok) return;
    void (async () => {
      await useAuthStore.getState().refresh();
      void navigate('/dashboard/playground', { replace: true });
    })();
  }, [fetcher.data, navigate]);

  const submit = (values: PasswordFormValues) => {
    if (saving) return;
    void fetcher.submit(values, { method: 'post' });
  };

  const handleSignOut = () => {
    if (saving) return;
    setSigningOut(true);
    void (async () => {
      try {
        await useAuthStore.getState().logout();
        void navigate('/', { replace: true });
      } finally {
        setSigningOut(false);
      }
    })();
  };

  const error = fetcher.data && !fetcher.data.ok ? fetcher.data.error : null;

  return (
    <ScrollArea axes="vertical" className="h-[100dvh]" contentClassName="h-full" noTabIndex>
      <main className={`grid ${SCROLLPORT_FILL_CLASS} place-items-center p-6 max-[520px]:p-4`}>
        <Panel className="w-[min(440px,100%)]">
          <div className="grid gap-4">
            <div className="grid gap-1">
              <h1 className="m-0 text-fui-fg1">{t('auth.changePassword.title')}</h1>
              <p className="m-0 text-fui-base200 leading-[var(--lineHeightBase300)] text-fui-fg2">
                {t('auth.changePassword.description')}
              </p>
            </div>
            <form
              className="grid gap-5"
              onSubmit={event => {
                void handleSubmit(submit)(event);
              }}
            >
              <Controller
                control={control}
                name="currentPassword"
                render={({ field }) => (
                  <Field
                    label={t('auth.changePassword.currentPassword')}
                    validationMessage={errors.currentPassword?.message ? t(errors.currentPassword.message) : undefined}
                    validationState={errors.currentPassword ? 'error' : 'none'}
                  >
                    <Input {...field} autoComplete="current-password" disabled={saving} type="password" />
                  </Field>
                )}
              />
              <Controller
                control={control}
                name="newPassword"
                render={({ field }) => (
                  <Field
                    label={t('auth.changePassword.newPassword')}
                    validationMessage={errors.newPassword?.message ? t(errors.newPassword.message) : undefined}
                    validationState={errors.newPassword ? 'error' : 'none'}
                  >
                    <Input {...field} autoComplete="new-password" disabled={saving} type="password" />
                  </Field>
                )}
              />
              <Controller
                control={control}
                name="confirmPassword"
                render={({ field }) => (
                  <Field
                    label={t('auth.changePassword.confirmPassword')}
                    validationMessage={errors.confirmPassword?.message ? t(errors.confirmPassword.message) : undefined}
                    validationState={errors.confirmPassword ? 'error' : 'none'}
                  >
                    <Input {...field} autoComplete="new-password" disabled={saving} type="password" />
                  </Field>
                )}
              />
              <div className="grid gap-2.5">
                <Button appearance="primary" disabledFocusable={saving} type="submit">
                  {t('auth.changePassword.submit')}
                </Button>
                <Button appearance="secondary" disabledFocusable={saving} onClick={handleSignOut} type="button">
                  {t('auth.logout.label')}
                </Button>
              </div>
            </form>
            {error && <OutcomeMessageBar>{error}</OutcomeMessageBar>}
          </div>
        </Panel>
      </main>
    </ScrollArea>
  );
}
