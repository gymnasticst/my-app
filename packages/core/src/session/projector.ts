/**
 * Adapted from OpenCode packages/core/src/session/projector.ts.
 * Upstream revision: 0d7474c9f4cbbb155638dc2bcd39d1b85d08c849
 *
 * Replays the durable session aggregate log into the current SQLite projection.
 * The current event inventory covers creation and rename; other session event
 * projections are added with their corresponding lifecycle slices.
 *
 * Copyright (c) 2025 opencode; MIT License. See repository NOTICE.
 */
import { Context, Effect, Layer } from "effect";
import type { Session } from "../../../schema/src/session.js";
import * as Store from "./store.js";

export interface Interface {
  readonly rebuild: (sessionID: Session.ID) => Effect.Effect<Session.Info | undefined>;
}

export class Service extends Context.Service<Service, Interface>()("@codeagent/SessionProjector") {}

export const make = (store: Store.Interface): Interface => ({
  rebuild: (sessionID) => store.rebuild(sessionID),
});

export const layer = () =>
  Layer.provide(
    Layer.effect(
      Service,
      Effect.gen(function* () {
        const store = yield* Store.Service;
        return Service.of(make(store));
      }),
    ),
    Store.layer(),
  );
