import {
  flowaySessionHeader,
  getSessionToken,
  invalidateSession,
} from '../auth/session';
import { changesPages, forgetPages } from '../page-data';
import { takeEarlyResponse } from '../page-files';

export const authFetch = async (
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> => {
  const headers = new Headers(init?.headers);
  const token = getSessionToken();
  if (token) headers.set(flowaySessionHeader, token);

  const response = await (takeEarlyResponse(input, init, token) ?? fetch(input, { ...init, headers }));
  if (response.status === 401) {
    invalidateSession(token);
  }
  if (response.ok && changesPages(input, init)) forgetPages();
  return response;
};
