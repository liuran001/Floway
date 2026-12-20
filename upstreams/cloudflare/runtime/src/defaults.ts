import type { UpstreamOptionDefaults } from '@floway-dev/upstream';

// Workers AI is an OpenAI-compatible third-party surface rather than OpenAI
// itself, so the conservative compatibility shims default on.
export const CLOUDFLARE_DEFAULT_OPTIONS: UpstreamOptionDefaults = {
  vendorDialect: 'standard',
  usageCachedTokensAccounting: 'auto',
  stripPromptCacheKey: false,
  instructionRole: 'preserve',
  inlineSystem: 'keep',
  emptyToolsToolChoiceNone: false,
  openaiChatCompletionsCustomTools: 'shim',
  openaiResponsesCompaction: 'shim',
  openaiResponsesWebSearch: 'shim',
  openaiResponsesImageGeneration: 'shim',
  openaiResponsesCollaboration: 'shim',
  openaiResponsesCustomTools: 'shim',
  openaiResponsesAgentMessages: 'native',
  openaiResponsesStandaloneToolOutput: 'native',
  openaiResponsesNullUnresolvedFunctionCallNamespace: true,
  openaiResponsesStore: 'preserve',
  openaiResponsesPersistentEffort: { preset: 'off' },
  anthropicMessagesWebSearch: 'shim',
  anthropicMessagesStripBillingAttribution: true,
  geminiGenerateContentWebSearch: 'shim',
  geminiGenerateContentUrlContext: 'shim',
};
