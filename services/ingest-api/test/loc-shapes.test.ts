import type { MeterSilentEvent, MonitoringEventReport } from '@4p/contracts';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { IngestStore } from '../src/db/store.js';
import type { Publisher } from '../src/publisher.js';
import {
  LOC_CALLBACK_PATH,
  LOC_CALLBACK_PATHS,
  locCallbackRoutes,
} from '../src/routes/loc-callback.js';

/** Records what reaches the store and the publisher, so we can see the cleaned-up reports. */
async function appWithFakeStore() {
  const stored: MonitoringEventReport[] = [];
  const published: MeterSilentEvent[] = [];
  const seen = new Set<string>();
  const store = {
    async addReports(subscriptionId: string, reports: MonitoringEventReport[], receivedAt: Date) {
      return reports.map((r) => {
        const key = `${r.msisdn}|${r.eventTime}|${r.lossOfConnectReason}`;
        const isNew = !seen.has(key);
        seen.add(key);
        if (isNew) stored.push(r);
        return {
          isNew,
          event: {
            eventId: key,
            subscriptionId,
            msisdn: r.msisdn,
            reasonCode: r.lossOfConnectReason,
            reasonGroup: 'DETACHED',
            eventTime: r.eventTime,
            receivedAt: receivedAt.toISOString(),
          } as MeterSilentEvent,
        };
      });
    },
  } as unknown as IngestStore;
  const publisher = {
    kind: 'test',
    async publish(events: MeterSilentEvent[]) {
      published.push(...events);
    },
  } as unknown as Publisher;
  const app = Fastify({ logger: false }).withTypeProvider<TypeBoxTypeProvider>();
  await app.register(locCallbackRoutes, { store, publisher });
  return { app, stored, published };
}

const report = (over: Record<string, unknown>) => ({
  monitoringType: 'LOSS_OF_CONNECTIVITY',
  msisdn: '61412345678',
  lossOfConnectReason: 0,
  eventTime: '2028-01-31T00:15:00+08:00',
  ...over,
});

async function post(over: Record<string, unknown>) {
  const ctx = await appWithFakeStore();
  const res = await ctx.app.inject({
    method: 'POST',
    url: LOC_CALLBACK_PATH,
    payload: { subscriptionId: 's', monitoringEventReports: [report(over)] },
  });
  return { ...ctx, res };
}

describe('LoC callback payload shapes', () => {
  it('takes the exact example from the Getting Started page', async () => {
    const { app, stored, published } = await appWithFakeStore();
    const res = await app.inject({
      method: 'POST',
      url: LOC_CALLBACK_PATH,
      payload: {
        subscriptionId: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
        monitoringEventReports: [
          {
            monitoringType: 'LOSS_OF_CONNECTIVITY',
            msisdn: '61412345678',
            lossOfConnectReason: 0,
            eventTime: '2028-01-31T00:15:00+08:00',
          },
        ],
      },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ accepted: 1, duplicates: 0 });
    expect(stored).toEqual([report({ eventTime: '2028-01-30T16:15:00.000Z' })]);
    expect(published).toHaveLength(1);
  });

  it.each(LOC_CALLBACK_PATHS)('answers on %s', async (path) => {
    const { app } = await appWithFakeStore();
    const res = await app.inject({
      method: 'POST',
      url: path,
      payload: { subscriptionId: 's', monitoringEventReports: [report({})] },
    });
    expect(res.statusCode).toBe(202);
  });

  it.each([
    ['61412345678', '61412345678'],
    ['+61412345678', '61412345678'],
    ['0412345678', '61412345678'],
    ['+61 412 345 678', '61412345678'],
    [61412345678, '61412345678'],
  ])('reads msisdn %j as %s', async (msisdn, want) => {
    const { res, stored } = await post({ msisdn });
    expect(res.statusCode).toBe(202);
    expect(stored[0]?.msisdn).toBe(want);
  });

  it.each([
    ['2026-11-20T03:15:00Z', '2026-11-20T03:15:00.000Z'],
    ['2026-11-20T03:15:00.123Z', '2026-11-20T03:15:00.123Z'],
    ['2024-02-29T14:15:00+11:00', '2024-02-29T03:15:00.000Z'],
    ['2026-11-20T14:15:00+11:00', '2026-11-20T03:15:00.000Z'],
    ['2026-11-20T11:15:00+0800', '2026-11-20T03:15:00.000Z'],
    ['2026-11-19T22:15:00-05:00', '2026-11-20T03:15:00.000Z'],
    ['2026-11-20T03:15:00', '2026-11-20T03:15:00.000Z'],
    ['2026-11-20 03:15:00Z', '2026-11-20T03:15:00.000Z'],
    [1795144500000, '2026-11-20T03:15:00.000Z'],
    [1795144500, '2026-11-20T03:15:00.000Z'],
  ])('reads eventTime %j as %s', async (eventTime, want) => {
    const { res, stored } = await post({ eventTime });
    expect(res.statusCode).toBe(202);
    expect(stored[0]?.eventTime).toBe(want);
  });

  it.each([
    [0, 0],
    [8, 8],
    ['7', 7],
    ['UE_DETACHED_MME', 0],
    ['MAX_DETECTION_TIME_EXPIRED_SGSN', 3],
    ['DEREGISTERED (AMF)', 6],
    ['PURGED_AMF', 8],
  ])('reads lossOfConnectReason %j as %d', async (lossOfConnectReason, want) => {
    const { res, stored } = await post({ lossOfConnectReason });
    expect(res.statusCode).toBe(202);
    expect(stored[0]?.lossOfConnectReason).toBe(want);
  });

  it('takes a batch of reports for many SIMs and counts repeats', async () => {
    const { app, stored, published } = await appWithFakeStore();
    const reports = Array.from({ length: 50 }, (_, i) =>
      report({ msisdn: `+614000000${String(i).padStart(2, '0')}`, lossOfConnectReason: i % 9 }),
    );
    reports.push(report({ msisdn: '+61400000000', lossOfConnectReason: 0 })); // same as the first
    const res = await app.inject({
      method: 'POST',
      url: LOC_CALLBACK_PATH,
      payload: { subscriptionId: 's', monitoringEventReports: reports },
    });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ accepted: 50, duplicates: 1 });
    expect(stored).toHaveLength(50);
    expect(published).toHaveLength(51); // repeats are passed on, the engine drops them by id
  });

  it('keeps extra fields Telstra might add', async () => {
    const { res, stored } = await post({ imsi: '505013456789012' });
    expect(res.statusCode).toBe(202);
    expect(stored[0]).toMatchObject({ imsi: '505013456789012' });
  });

  it.each([
    ['msisdn', 'abc'],
    ['msisdn', '123'],
    ['eventTime', 'yesterday'],
    ['eventTime', '2026-13-45T99:00:00Z'],
    ['eventTime', '2026-02-29T03:15:00Z'],
    ['eventTime', '2026-02-30T03:15:00Z'],
    ['eventTime', '2026-04-31T03:15:00Z'],
    ['eventTime', '2026-11-20T24:00:00Z'],
    ['eventTime', 1e30],
    ['eventTime', 1e15],
    ['lossOfConnectReason', 9],
    ['lossOfConnectReason', 'SOMETHING_ELSE'],
  ])('rejects a bad %s (%j) with 400 and stores nothing', async (field, value) => {
    const { app, stored } = await appWithFakeStore();
    const res = await app.inject({
      method: 'POST',
      url: LOC_CALLBACK_PATH,
      payload: {
        subscriptionId: 's',
        monitoringEventReports: [report({}), report({ [field]: value })],
      },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors[0]).toMatchObject({ index: 1, field });
    expect(stored).toHaveLength(0);
  });

  it('rejects a callback without a subscriptionId', async () => {
    const { app } = await appWithFakeStore();
    const res = await app.inject({
      method: 'POST',
      url: LOC_CALLBACK_PATH,
      payload: { monitoringEventReports: [report({})] },
    });
    expect(res.statusCode).toBe(400);
  });
});
