import type { Router } from 'express';
import type { Pool } from 'pg';
import { GenerationCoordinator } from './ai.coordinator.js';
import { createAIRouter, type AIAuthGuards } from './ai.routes.js';
import { AISummaryService, PgAICatalogRepository } from './ai.service.js';
import { DEFAULT_AI_OUTPUT_POLICY, type AIOutputPolicy, type AIProvider } from './ai.types.js';
import { AIUsagePolicy, PgAIUsageRepository } from './ai.usage.js';
import { GeminiProviderAdapter } from './gemini.provider.js';

export interface AIEnvConfig {
  GEMINI_API_KEY: string;
  GEMINI_MODEL: string;
  GEMINI_API_BASE_URL: string;
  AI_TIMEOUT_MS: number;
  AI_MAX_SYSTEM_CALLS_PER_DAY: number;
  AI_MAX_CUSTOMER_CALLS_PER_DAY: number;
  AI_SUMMARY_MAX_WORDS: number;
}

export interface AIAssistantConfig {
  geminiApiKey: string;
  geminiModel: string;
  geminiApiBaseUrl: string;
  aiTimeoutMs: number;
  maxSystemCallsPerDay: number;
  maxCustomerCallsPerDay: number;
  summaryMaxWords: number;
  minSuggestions?: number;
  maxSuggestions?: number;
  suggestionTtlHours?: number;
  leaseDurationSec?: number;
}

export function aiConfigFromEnv(env: AIEnvConfig): AIAssistantConfig {
  return {
    geminiApiKey: env.GEMINI_API_KEY,
    geminiModel: env.GEMINI_MODEL,
    geminiApiBaseUrl: env.GEMINI_API_BASE_URL,
    aiTimeoutMs: env.AI_TIMEOUT_MS,
    maxSystemCallsPerDay: env.AI_MAX_SYSTEM_CALLS_PER_DAY,
    maxCustomerCallsPerDay: env.AI_MAX_CUSTOMER_CALLS_PER_DAY,
    summaryMaxWords: env.AI_SUMMARY_MAX_WORDS,
  };
}

export interface AIAssistantModuleDeps {
  pool: Pool;
  auth: AIAuthGuards;
  config: AIAssistantConfig;
  provider?: AIProvider;
}

export interface AIAssistantModule {
  router: Router;
  provider: AIProvider;
  usagePolicy: AIUsagePolicy;
  coordinator: GenerationCoordinator;
  outputPolicy: AIOutputPolicy;
  summaryService: AISummaryService;
}

export function createAIAssistantModule(deps: AIAssistantModuleDeps): AIAssistantModule {
  const outputPolicy: AIOutputPolicy = {
    maxSummaryWords: deps.config.summaryMaxWords,
    minSuggestions: deps.config.minSuggestions ?? DEFAULT_AI_OUTPUT_POLICY.minSuggestions,
    maxSuggestions: deps.config.maxSuggestions ?? DEFAULT_AI_OUTPUT_POLICY.maxSuggestions,
    responseTimeoutMs: deps.config.aiTimeoutMs,
    suggestionTtlHours:
      deps.config.suggestionTtlHours ?? DEFAULT_AI_OUTPUT_POLICY.suggestionTtlHours,
    leaseDurationSec: deps.config.leaseDurationSec ?? DEFAULT_AI_OUTPUT_POLICY.leaseDurationSec,
  };

  const provider: AIProvider =
    deps.provider ??
    new GeminiProviderAdapter({
      apiKey: deps.config.geminiApiKey,
      model: deps.config.geminiModel,
      baseUrl: deps.config.geminiApiBaseUrl,
      defaultTimeoutMs: outputPolicy.responseTimeoutMs,
      maxTimeoutMs: outputPolicy.responseTimeoutMs,
    });

  const usagePolicy = new AIUsagePolicy(new PgAIUsageRepository(deps.pool), {
    maxSystemCallsPerDay: deps.config.maxSystemCallsPerDay,
    maxCustomerCallsPerDay: deps.config.maxCustomerCallsPerDay,
  });

  const coordinator = new GenerationCoordinator(
    deps.pool,
    outputPolicy.responseTimeoutMs,
    outputPolicy.leaseDurationSec,
  );

  const catalogRepo = new PgAICatalogRepository(deps.pool);
  const summaryService = new AISummaryService({
    catalogRepo,
    coordinator,
    usagePolicy,
    provider,
    outputPolicy,
  });

  const router = createAIRouter(summaryService, deps.auth);

  return {
    router,
    provider,
    usagePolicy,
    coordinator,
    outputPolicy,
    summaryService,
  };
}
