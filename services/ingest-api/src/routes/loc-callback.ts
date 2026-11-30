import { reasonGroup } from '@4p/contracts';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from 'typebox';
import type { IngestStore } from '../db/store.js';
import { normalizeReports } from '../loc-normalize.js';
import type { Publisher } from '../publisher.js';

/** The callback URL we give Telstra when subscribing meters to Loss of Connectivity. */
export const LOC_CALLBACK_PATH = '/loss-of-connectivity/v0/events';
/** Same handler under v1, since Telstra's Getting Started page uses v1 and the OpenAPI file v0. */
export const LOC_CALLBACK_PATHS = [LOC_CALLBACK_PATH, '/loss-of-connectivity/v1/events'] as const;

/**
 * Only the outer shape is checked here. Each report is checked and cleaned up by
 * normalizeReports, which takes the variations Telstra's docs allow (see loc-normalize.ts).
 */
const LocCallbackBody = Type.Object(
  {
    subscriptionId: Type.String({ minLength: 1 }),
    monitoringEventReports: Type.Array(Type.Unknown(), { minItems: 1, maxItems: 10_000 }),
  },
  { additionalProperties: true },
);

export interface LocCallbackOptions {
  /** Left out in tests that don't need a database: reports are then only logged. */
  store?: IngestStore;
  /** Hands the events to the engine. Left out = store only. */
  publisher?: Publisher;
}

export const locCallbackRoutes: FastifyPluginAsyncTypebox<LocCallbackOptions> = async (
  app,
  { store, publisher },
) => {
  for (const path of LOC_CALLBACK_PATHS) {
    app.post(
      path,
      {
        schema: {
          body: LocCallbackBody,
          response: {
            202: Type.Object({ accepted: Type.Integer(), duplicates: Type.Integer() }),
            400: Type.Object(
              {
                error: Type.String(),
                message: Type.String(),
                errors: Type.Optional(
                  Type.Array(
                    Type.Object({
                      index: Type.Integer(),
                      field: Type.String(),
                      value: Type.Unknown(),
                      issue: Type.String(),
                    }),
                  ),
                ),
              },
              { additionalProperties: true },
            ),
          },
        },
      },
      async (req, reply) => {
        const { subscriptionId } = req.body;
        const normalized = normalizeReports(req.body.monitoringEventReports);
        if (!normalized.ok) {
          req.log.warn(
            { subscriptionId, errors: normalized.errors },
            'bad loss of connectivity report',
          );
          return reply.code(400).send({
            error: 'Bad Request',
            message: 'some monitoringEventReports could not be read',
            errors: normalized.errors,
          });
        }
        const monitoringEventReports = normalized.reports;
        for (const report of monitoringEventReports) {
          req.log.info(
            {
              subscriptionId,
              msisdn: report.msisdn,
              reasonCode: report.lossOfConnectReason,
              reasonGroup: reasonGroup(report.lossOfConnectReason),
              eventTime: report.eventTime,
            },
            'loss of connectivity reported',
          );
        }
        // If the database or the hand-off fails this throws and Fastify answers 500, so Telstra
        // retries. Repeats are not stored twice but are passed on again (the engine drops them
        // by event id), so nothing is lost when only the hand-off failed.
        if (!store) {
          return reply.code(202).send({ accepted: monitoringEventReports.length, duplicates: 0 });
        }
        const results = await store.addReports(subscriptionId, monitoringEventReports, new Date());
        await publisher?.publish(results.map((r) => r.event));
        const accepted = results.filter((r) => r.isNew).length;
        return reply.code(202).send({ accepted, duplicates: results.length - accepted });
      },
    );
  }
};
