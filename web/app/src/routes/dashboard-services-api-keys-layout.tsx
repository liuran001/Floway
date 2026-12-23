import { useLayoutEffect } from 'react';
import { Outlet } from 'react-router';

import { API_KEYS_ROOT, fetchApiKeysSection, useApiKeysDataStore, type ApiKeysSectionData } from '../components/api-keys/data-store';
import { loadPage } from '../page-data';
import { usePageData } from '../use-page-data';
import type { Route } from './+types/dashboard-services-api-keys-layout';
import { dashboardSubpageHandle } from './dashboard-route-handle';
import { requireDashboardSession } from './guards';
import { revalidateOutsideSection } from './revalidation';

export const handle = dashboardSubpageHandle(API_KEYS_ROOT);

export async function clientLoader({ request }: Pick<Route.ClientLoaderArgs, 'request'>): Promise<ApiKeysSectionData> {
  requireDashboardSession();
  const section = await loadPage(request, fetchApiKeysSection, { key: API_KEYS_ROOT });
  useApiKeysDataStore.getState().enterSection(section);
  return section;
}

export const shouldRevalidate = revalidateOutsideSection(API_KEYS_ROOT);

export default function DashboardServicesApiKeysLayout({ loaderData }: Route.ComponentProps) {
  const section = usePageData(loaderData);
  useLayoutEffect(() => {
    if (section !== loaderData) useApiKeysDataStore.getState().setSnapshot(section);
  }, [loaderData, section]);
  return <Outlet />;
}
