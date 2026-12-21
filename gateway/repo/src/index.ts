import type { Repo } from './types.ts';

let _repo: Repo | null = null;

export function initRepo(repo: Repo): void {
  _repo = repo;
}

export function getRepo(): Repo {
  if (!_repo) throw new Error('Repo not initialized — call initRepo() first');
  return _repo;
}

export { groupNameKey } from './group-names.ts';
export {
  cloneStoredOpenAIResponsesItem,
  cloneStoredOpenAIResponsesSnapshot,
  compareOpenAIResponsesItemsByFreshness,
  scopedOpenAIResponsesKey,
} from './openai-responses/clone.ts';
export {
  createOpenAIResponsesContentHasher,
  type OpenAIResponsesContentHasher,
} from './openai-responses/hash.ts';
export {
  OPENAI_RESPONSES_REFRESH_GRANULARITY_MS,
  openaiResponsesStateCutoff,
  quantizeOpenAIResponsesRefreshedAt,
} from './openai-responses/retention.ts';
export { SEED_ADMIN_USER_ID } from './seed-admin.ts';
export {
  deriveServerSecretSubkey,
  generateServerSecret,
  parseServerSecret,
  type ServerSecretDomain,
} from './server-secret.ts';
export { SPILLED_FILE_STAGE_GRACE_MS } from './spilled-files-policy.ts';
export { SqlRepo } from './sql.ts';
export {
  type OverviewBucket,
  overviewBucketId,
  overviewBucketKey,
} from './monitoring/bucket-sql.ts';
export type {
  ApiKey,
  BackoffRow,
  CatalogUpstreamRow,
  ClientSettingsRecord,
  ClientSettingsRepo,
  ExpirationDomain,
  ExpirationSweepCompletion,
  Group,
  HydratedRequestLog,
  ModelAliasesRepo,
  ModelAliasRecord,
  OAuthIdentitiesRepo,
  OAuthIdentity,
  OAuthIdentityInput,
  OAuthState,
  OAuthStatesRepo,
  PerformanceSliceQuery,
  ProxyDialBackoffPolicy,
  ProxyRecord,
  Repo,
  RequestLogFilter,
  RequestLogListPage,
  RequestLogQuery,
  RequestLogsRepo,
  ResolvedUpstreamModelMatch,
  ScheduledMaintenanceRepo,
  SiteSettings,
  StoredOpenAIResponsesItem,
  StoredOpenAIResponsesSnapshot,
  StoredPluginEvaluation,
  StoredPluginRecord,
  StoredPluginServerStatus,
  StoredUpstreamMeta,
  StoredUpstreamRecord,
  StoredUpstreamResponsesState,
  UpstreamCatalogFilter,
  UpstreamModelEntry,
  UpstreamModelsCacheState,
  UpstreamModelsWritePayload,
  UpstreamResponsesStateBackend,
  UpstreamResponsesStateMatch,
  UpstreamResponsesStateRepo,
  AuthChallenge,
  AuthChallengesRepo,
  User,
  UserDirectory,
  UserPasskey,
  UserPasskeyInput,
  UserPasskeyRestoreInput,
  UserPasskeysRepo,
  UserPreferencesRepo,
  UserRecoveryCode,
  UserRecoveryCodeInput,
  UserRecoveryCodesRepo,
  UserTotp,
  UserTotpRepo,
} from './types.ts';
export { serializeStoredConfig, serializeStoredState } from './upstreams/json.ts';
export {
  parseUpstreamHue,
  parseUpstreamKind,
} from './upstreams/parse.ts';
