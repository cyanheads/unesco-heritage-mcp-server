/**
 * @fileoverview Malformed Data Hub documents at the tool and resource boundaries.
 * @module tests/tools/document-recovery.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { geoparkResource } from '@/mcp-server/resources/definitions/geopark.resource.js';
import { getGeoparkTool } from '@/mcp-server/tools/definitions/get-geopark.tool.js';
import { searchBiosphereReservesTool } from '@/mcp-server/tools/definitions/search-biosphere-reserves.tool.js';
import { rejectionFrom, settle, withFakeTimers } from '../fixtures/failures.js';
import { readResource } from '../fixtures/resource.js';
import { allText, disposeServiceAfterEach, errorOf, useHub } from '../fixtures/tool.js';

disposeServiceAfterEach();
afterEach(() => vi.useRealTimers());

it.each([
  ['eg0001', 'meta', 'metadata', () => runToolContract(getGeoparkTool, { ugg_id: 'EUFR90' })],
  ['mab001', 'export', 'export', () => runToolContract(searchBiosphereReservesTool, { limit: 1 })],
] as const)(
  'reports an unreadable %s document on the first call and during backoff',
  async (dataset, kind, document, call) => {
    withFakeTimers();
    const hub = useHub({
      intercept: (request) =>
        request.dataset === dataset && request.kind === kind
          ? Response.json({ records: [] })
          : undefined,
    });
    for (const result of [await settle(call()), await call()]) {
      const error = errorOf(result);
      expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expect(error.message).toContain(`returned an unreadable ${document} document`);
      expect(error.data).toMatchObject({
        reason: 'snapshot_unavailable',
        retryable: true,
        dataset,
        retryAfter: expect.any(Number),
        recovery: { hint: expect.stringContaining(`unreadable ${document} document`) },
      });
      expect(allText(result)).toContain(error.message);
      expect(allText(result)).toContain(`Recovery: ${error.data?.recovery?.hint}`);
    }
    expect(hub.callsFor(dataset, kind)).toHaveLength(3);
  },
);

it('preserves the unreadable metadata recovery on a resource read during backoff', async () => {
  withFakeTimers();
  const hub = useHub({
    intercept: () => Response.json({ records: [] }),
  });
  await settle(runToolContract(getGeoparkTool, { ugg_id: 'EUFR90' }));
  const error = await rejectionFrom(readResource(geoparkResource, 'unesco://geopark/EUFR90'));
  expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
  expect(error.message).toContain('returned an unreadable metadata document');
  expect(error.data).toMatchObject({
    reason: 'snapshot_unavailable',
    retryable: true,
    dataset: 'eg0001',
    retryAfter: expect.any(Number),
    recovery: { hint: expect.stringContaining('unreadable metadata document') },
  });
  expect(hub.callsFor('eg0001', 'meta')).toHaveLength(3);
});
