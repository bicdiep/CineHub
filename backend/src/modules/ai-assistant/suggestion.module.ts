import type { Router } from 'express';
import type { Pool } from 'pg';
import type { AIAssistantCore } from './ai.module.js';
import type { AIAuthGuards } from './ai.routes.js';
import { PgSuggestionRepository } from './suggestion.repository.js';
import { createSuggestionRouter } from './suggestion.routes.js';
import { AISuggestionService } from './suggestion.service.js';

export interface AISuggestionsModuleDeps {
  pool: Pool;
  auth: AIAuthGuards;
  /**
   * The shared AI primitives of CH-100. Pass `aiAssistant` from `ai.instance.ts` in `app.ts` only;
   * tests pass doubles, so they never import `ai.instance.ts` (it needs the environment).
   */
  ai: Pick<AIAssistantCore, 'provider' | 'usagePolicy' | 'coordinator' | 'outputPolicy'>;
  logger?: Pick<Console, 'warn' | 'error'>;
}

export interface AISuggestionsModule {
  router: Router;
  service: AISuggestionService;
}

export function createAISuggestionsModule(deps: AISuggestionsModuleDeps): AISuggestionsModule {
  const service = new AISuggestionService({
    pool: deps.pool,
    repository: new PgSuggestionRepository(),
    coordinator: deps.ai.coordinator,
    usagePolicy: deps.ai.usagePolicy,
    provider: deps.ai.provider,
    outputPolicy: deps.ai.outputPolicy,
    logger: deps.logger,
  });
  return { router: createSuggestionRouter(service, deps.auth), service };
}
