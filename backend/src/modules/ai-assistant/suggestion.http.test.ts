import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import express from 'express';
import { aiErrorHandler, type AIAuthGuards } from './ai.routes.js';
import { AIAssistantError } from './ai.types.js';
import { createSuggestionRouter } from './suggestion.routes.js';
import type { AISuggestionService } from './suggestion.service.js';
import type { SuggestionsView } from './suggestion.types.js';

const VIEW: SuggestionsView = {
  label: 'EXPLORE',
  title: 'Khám phá phim',
  isFallback: true,
  fallbackReason: 'INSUFFICIENT_DATA',
  message: 'Chưa đủ thông tin để cá nhân hóa gợi ý.',
  generatedAt: null,
  expiresAt: null,
  items: [],
};

describe('GET /api/v1/ai/suggestions router contract (UC23, standalone Express)', () => {
  let server: Server;
  let baseUrl = '';
  let outcome: SuggestionsView | Error = VIEW;
  const calledWith: string[] = [];

  before(async () => {
    const mockAuth: AIAuthGuards = {
      authenticate: (req, res, next) => {
        const role = req.header('x-test-role');
        if (!role) {
          res.status(401).json({ error: { code: 'SESSION_INVALID', message: 'Unauthorized' } });
          return;
        }
        req.auth = {
          userId: req.header('x-test-user') ?? '1',
          jti: 'test-jti',
          role: role as 'CUSTOMER' | 'DISTRIBUTOR' | 'ADMIN',
          distributorStatus: null,
        };
        next();
      },
      requireRole:
        (...roles) =>
        (req, res, next) => {
          if (!req.auth || !roles.includes(req.auth.role)) {
            res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } });
            return;
          }
          next();
        },
    };
    const stubService = {
      async getSuggestions(customerId: string): Promise<SuggestionsView> {
        calledWith.push(customerId);
        if (outcome instanceof Error) throw outcome;
        return outcome;
      },
    } as unknown as AISuggestionService;

    const app = express();
    app.use('/api/v1', createSuggestionRouter(stubService, mockAuth));
    app.use((_req, res) => {
      res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
    });
    app.use(aiErrorHandler);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const get = (headers: Record<string, string> = {}, query = '') =>
    fetch(`${baseUrl}/api/v1/ai/suggestions${query}`, { headers });

  test('401 without a session and 403 for a Distributor or an Administrator', async () => {
    assert.equal((await get()).status, 401);
    assert.equal((await get({ 'x-test-role': 'DISTRIBUTOR' })).status, 403);
    assert.equal((await get({ 'x-test-role': 'ADMIN' })).status, 403);
    assert.deepEqual(calledWith, []);
  });

  test('a Customer gets 200 { data } that is never cached', async () => {
    const res = await get({ 'x-test-role': 'CUSTOMER', 'x-test-user': '42' });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { data: VIEW });
  });

  test('the customer id is the one of the session, never one given in the request', async () => {
    calledWith.length = 0;
    await get({ 'x-test-role': 'CUSTOMER', 'x-test-user': '42' }, '?userId=7&customerId=7');
    assert.deepEqual(calledWith, ['42']);
  });

  test('an error of the service is formatted by the AI error handler', async () => {
    outcome = new AIAssistantError(400, 'VALIDATION_ERROR', 'Invalid customer identifier');
    const res = await get({ 'x-test-role': 'CUSTOMER' });
    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: { code: string } };
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    outcome = VIEW;
  });

  test('other methods and unknown paths are not served', async () => {
    const post = await fetch(`${baseUrl}/api/v1/ai/suggestions`, {
      method: 'POST',
      headers: { 'x-test-role': 'CUSTOMER' },
    });
    assert.equal(post.status, 404);
    assert.equal((await fetch(`${baseUrl}/api/v1/ai/suggestion`)).status, 404);
  });
});
