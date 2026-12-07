# AI assistant

Own spoiler-free summaries and personalized recommendations. Call the provider only through a
server-side adapter; never expose its key to the browser or call it inside a database transaction.

- UC22 spoiler-free summary: `ai.service.ts`, `GET /api/v1/ai/movies/:id/summary`.
- UC23 "Suggested for You": `suggestion.*.ts`, `GET /api/v1/ai/suggestions`. Both share the provider,
  the daily quota and the generation coordinator of `ai.module.ts`.
- Details and the order of the UC23 flow: `docs/ai-assistant-integration.md`, section 4.
