import { Controller, useFormContext } from 'react-hook-form';

import { useTranslation } from './translation';
import type { CloudflareDashboardUpstreamRecord } from '@floway-dev/upstream-cloudflare-control-plane';
import { ApiKeySecretField, type UpstreamConfigSectionProps, type UpstreamEditorValues } from '@floway-dev/upstream-web';
import { Input } from '@floway-dev/web-ui';
import { Field } from '@floway-dev/web-winui';

type CloudflareFormValues = UpstreamEditorValues<
  CloudflareDashboardUpstreamRecord['config'],
  CloudflareDashboardUpstreamRecord['state']
>;

export function CloudflareConfig({ readOnly }: UpstreamConfigSectionProps<CloudflareDashboardUpstreamRecord>) {
  const { t } = useTranslation();
  const { control } = useFormContext<CloudflareFormValues>();
  return <div className="grid gap-4">
    <Field label={t('upstreamVendors.cloudflare.editor.accountId')}>
      <Controller
        control={control}
        name="config.accountId"
        render={({ field }) => <Input
          className="font-mono"
          name={field.name}
          onBlur={field.onBlur}
          onChange={(_, data) => field.onChange(data.value)}
          placeholder={t('upstreamVendors.cloudflare.editor.accountIdPlaceholder')}
          readOnly={readOnly}
          ref={field.ref}
          value={field.value}
        />}
      />
    </Field>
    <ApiKeySecretField readOnly={readOnly} />
  </div>;
}
