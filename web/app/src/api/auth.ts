import type { InferResponseType } from 'hono/client';

import { api, callApi, type ApiResult } from './client';
import type { UserPreferences } from '@floway-dev/gateway-contracts';

type MeResponse = InferResponseType<typeof api.auth.me.$get, 200>;
type LoginResponseRaw = InferResponseType<typeof api.auth.login.$post, 200>;
export type LoginResponse = Extract<LoginResponseRaw, { token: string }>;
export type LoginStartResponse = Extract<LoginResponseRaw, { requiresTwoFactor: true }>;
type OAuthProvidersResponse = InferResponseType<typeof api.api.oauth.providers.$get, 200>;
export type OAuthProviderInfo = OAuthProvidersResponse['providers'][number];
type ChangeOwnPasswordResponse = InferResponseType<typeof api.api.users.me.password.$patch, 200>;
type UpdateOwnPreferencesResponse = InferResponseType<typeof api.api.users.me.preferences.$patch, 200>;
type SecurityResponse = InferResponseType<typeof api.api.users.me.security.$get, 200>;
type TotpSetupResponse = InferResponseType<typeof api.api.users.me.totp.setup.$post, 200>;
type TotpEnableResponse = InferResponseType<typeof api.api.users.me.totp.enable.$post, 200>;
type PasskeyRegistrationOptionsResponse = InferResponseType<typeof api.api.users.me.passkeys.register.options.$post, 200>;
type PasskeyRegistrationVerifyResponse = InferResponseType<typeof api.api.users.me.passkeys.register.verify.$post, 201>;
type PasskeyListResponse = InferResponseType<typeof api.api.users.me.passkeys.$get, 200>;
type PasskeyLoginOptionsResponse = InferResponseType<typeof api.auth.passkey.options.$post, 200>;
type PasskeyLoginVerifyResponse = InferResponseType<typeof api.auth.passkey.verify.$post, 200>;
export type AuthUser = MeResponse['user'];
export type SecurityInfo = SecurityResponse;
export type PasskeyInfo = PasskeyListResponse[number];

export const getCurrentSession = (): Promise<ApiResult<MeResponse>> =>
  callApi(() => api.auth.me.$get());

export const login = (body: { username: string; password: string }): Promise<ApiResult<LoginResponseRaw>> =>
  callApi(() => api.auth.login.$post({ json: body }));

export const loginTwoFactor = (body: { challengeToken: string; code: string }): Promise<ApiResult<LoginResponse>> =>
  callApi(() => api.auth.login['2fa'].$post({ json: body }));

export const getOAuthProviders = (): Promise<ApiResult<OAuthProvidersResponse>> =>
  callApi(() => api.api.oauth.providers.$get());

export const loginWithOAuth = (provider: string, code: string, state: string): Promise<ApiResult<LoginResponseRaw>> =>
  callApi(() => api.api.oauth[':provider'].$get({ param: { provider }, query: { code, state } }));

export const getPasskeyLoginOptions = (username?: string): Promise<ApiResult<PasskeyLoginOptionsResponse>> =>
  callApi(() => api.auth.passkey.options.$post({ json: username ? { username } : {} }));

export const verifyPasskeyLogin = (body: { challengeKey: string; response: unknown }): Promise<ApiResult<PasskeyLoginVerifyResponse>> =>
  callApi(() => api.auth.passkey.verify.$post({ json: body as never }));

export const changeOwnPassword = (body: { currentPassword: string; newPassword: string }): Promise<ApiResult<ChangeOwnPasswordResponse>> =>
  callApi(() => api.api.users.me.password.$patch({ json: body }));

export const updateOwnPreferences = (body: Partial<UserPreferences>): Promise<ApiResult<UpdateOwnPreferencesResponse>> =>
  callApi(() => api.api.users.me.preferences.$patch({ json: body }));

export const getOwnSecurity = (): Promise<ApiResult<SecurityResponse>> =>
  callApi(() => api.api.users.me.security.$get());

export const setupTotp = (): Promise<ApiResult<TotpSetupResponse>> =>
  callApi(() => api.api.users.me.totp.setup.$post());

export const enableTotp = (code: string): Promise<ApiResult<TotpEnableResponse>> =>
  callApi(() => api.api.users.me.totp.enable.$post({ json: { code } }));

export const disableTotp = (body: { code?: string; password?: string }): Promise<ApiResult<{ ok: boolean }>> =>
  callApi(() => api.api.users.me.totp.disable.$post({ json: body as never }));

export const getPasskeyRegistrationOptions = (): Promise<ApiResult<PasskeyRegistrationOptionsResponse>> =>
  callApi(() => api.api.users.me.passkeys.register.options.$post());

export const verifyPasskeyRegistration = (body: { challengeKey: string; response: unknown; name?: string }): Promise<ApiResult<PasskeyRegistrationVerifyResponse>> =>
  callApi(() => api.api.users.me.passkeys.register.verify.$post({ json: body as never }));

export const listOwnPasskeys = (): Promise<ApiResult<PasskeyListResponse>> =>
  callApi(() => api.api.users.me.passkeys.$get());

export const deleteOwnPasskey = (id: number): Promise<ApiResult<{ ok: boolean }>> =>
  callApi(() => api.api.users.me.passkeys[':id'].$delete({ param: { id: String(id) } }));
