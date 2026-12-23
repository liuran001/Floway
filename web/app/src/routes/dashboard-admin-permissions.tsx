import type { ShouldRevalidateFunctionArgs } from 'react-router';

import { loadPermissionsData, unloadedPermissionsData } from '../components/access-control/data';
import { PermissionsWorkspace } from '../components/access-control/workspace';
import { loadPage } from '../page-data';
import { usePageData } from '../use-page-data';
import type { Route } from './+types/dashboard-admin-permissions';
import { requireDashboardPermissions } from './guards';

export async function clientLoader({ request }: Pick<Route.ClientLoaderArgs, 'request'>) {
  const user = await requireDashboardPermissions();
  return await loadPage(request, async () => ({ ...await loadPermissionsData(unloadedPermissionsData), admin: user.isAdmin }), { stored: true });
}

export const shouldRevalidate = ({ currentUrl, nextUrl, defaultShouldRevalidate }: ShouldRevalidateFunctionArgs) =>
  currentUrl.pathname !== nextUrl.pathname && defaultShouldRevalidate;

export default function DashboardAdminPermissions({ loaderData }: Route.ComponentProps) {
  const data = usePageData(loaderData);
  return <PermissionsWorkspace admin={data.admin} initial={data} />;
}
