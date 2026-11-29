import { env } from '../../config/env.js';
import { pool } from '../../database/pool.js';
import { aiConfigFromEnv, createAIAssistantCore, type AIAssistantCore } from './ai.module.js';

/**
 * Shared singleton AI Assistant core (`provider`, `usagePolicy`, `coordinator`, `outputPolicy`,
 * `summaryService`) initialized directly from `pool` and `env` with zero dependency on `app.ts`.
 * Import from this module in downstream services (e.g. UC23 suggestions) to avoid circular imports.
 */
export const aiAssistant: AIAssistantCore = createAIAssistantCore({
  pool,
  config: aiConfigFromEnv(env),
});
