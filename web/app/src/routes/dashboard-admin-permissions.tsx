import type { ShouldRevalidateFunctionArgs } from 'react-router';

import { loadPermissionsData, resolvePermissionsKinds, unloadedPermissionsData } from '../components/access-control/data';
import { PermissionsWorkspace } from '../components/access-control/workspace';
import { loadPage } from '../page-data';
import { usePageData } from '../use-page-data';
import type { Route } from './+types/dashboard-admin-permissions';
import { requireDashboardPermissions } from './guards';

export async function clientLoader({ request }: Pick<Route.ClientLoaderArgs, 'request'>) {
  const user = await requireDashboardPermissions();
  const data = await loadPage(request, async () => ({ ...await loadPermissionsData(unloadedPermissionsData), admin: user.isAdmin }), { stored: true });
  // Kept data may be from a visit whose plugins this page load has not loaded.
  await resolvePermissionsKinds(data);
  return data;
}

export const shouldRevalidate = ({ currentUrl, nextUrl, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  currentUrl.pathname !== nextUrl.pathname && defaultShouldRevalidate;

export default function DashboardAdminPermissions({ loaderData }: Route.ComponentProps) {
  const data = usePageData(loaderData);
  return <PermissionsWorkspace admin={data.admin} initial={data} />;
}
