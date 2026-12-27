import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetConfigCache } from '../../src/config/env';
import { createTestHarness, TestHarness } from '../helpers/test-context';

describe('Integration: Rate Limiting (Bonus B3)', () => {
  let harness: TestHarness;

  beforeAll(async () => {
    harness = await createTestHarness({
      withWorkers: false,
      envOverrides: {
        RATE_LIMIT_MAX_RPM: '5'
      }
    });
  });

  beforeEach(async () => {
    await harness.reset();
  });

  afterAll(async () => {
    await harness.close();
    process.env.RATE_LIMIT_MAX_RPM = '2000';
    resetConfigCache();
  });

  it('returns 429 RATE_LIMIT_EXCEEDED with standard error format when threshold exceeded', async () => {
    let hit429 = false;
    for (let i = 0; i < 8; i++) {
      const res = await harness.app.inject({ method: 'GET', url: '/health' });
      if (res.statusCode === 429) {
        hit429 = true;
        expect(res.json().error.code).toBe('RATE_LIMIT_EXCEEDED');
        expect(res.json().error.request_id).toBeTruthy();
        break;
      }
    }
    expect(hit429).toBe(true);
  });
});
