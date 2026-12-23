import { redirect } from 'react-router';

import { api, callApi } from '../api/client';
import { loadEditorAux } from '../components/upstream-editor/data';
import { UpstreamEditorPage } from '../components/upstream-editor/page';
import { loadPage } from '../page-data';
import { ensureUpstreamKindsResolved, preloadUpstreamKindEditor } from '../upstreams';
import { restartOnNewerData } from '../use-page-data';
import type { Route } from './+types/dashboard-providers-upstreams-edit';
import { dashboardWorkspaceSubpageHandle } from './dashboard-route-handle';
import { requireDashboardUser } from './guards';
import { revalidateOnPathnameChange } from './revalidation';

export const handle = dashboardWorkspaceSubpageHandle('/dashboard/providers/upstreams');

const loadPageData = async (id: string) => {
  const auxPromise = loadEditorAux(id);
  // Awaited below, unless the record itself is refused first.
  auxPromise.catch(() => {});
  const recordResult = await callApi(() => api.api.upstreams[':id'].$get({ param: { id } }));
  if (recordResult.error?.status === 404) {
    throw redirect('/dashboard/providers/upstreams?missing=1');
  }
  if (recordResult.error) throw new Error(recordResult.error.message);
  if (recordResult.data.editLevel === 'off' && !recordResult.data.view) throw redirect('/dashboard/providers/upstreams');
  const [, , aux] = await Promise.all([
    ensureUpstreamKindsResolved([recordResult.data.kind]),
    preloadUpstreamKindEditor(recordResult.data.kind),
    auxPromise,
  ]);
  return {
    ...aux,
    view: recordResult.data.view,
    editLevel: recordResult.data.editLevel,
    record: recordResult.data,
    discovered: recordResult.data.cachedModels,
    mode: 'edit' as const,
  };
};

export async function clientLoader({ params, request }: Pick<Route.ClientLoaderArgs, 'params' | 'request'>) {
  await requireDashboardUser();
  return await loadPage(request, () => loadPageData(params.id));
}

export const shouldRevalidate = revalidateOnPathnameChange;

export default restartOnNewerData(DashboardProvidersUpstreamsEdit);

function DashboardProvidersUpstreamsEdit({ loaderData }: Route.ComponentProps) {
  return <UpstreamEditorPage data={loaderData} />;
}
