import { AsyncLocalStorage } from "node:async_hooks";
import { Effect, Fiber, Tracer } from "effect";

interface Lease {
  active: boolean;
}

const leases = new AsyncLocalStorage<ReadonlyMap<symbol, Lease>>();

export function detachSqliteLease<A>(start: () => A): A {
  return leases.exit(start);
}

/** Keep the owner across JS promise callbacks, including ones which start a fresh Effect runtime. */
export function sqliteLeaseOwner(reentrancyTimeoutMs: number) {
  const client = Symbol("SQLite client");

  // Stream pulls restore the enclosing Effect context before calling downstream
  // consumers on the same fiber. Keep their scoped checkout visible there too.
  const reservations = new WeakMap<Fiber.Fiber<unknown, unknown>, Set<Lease>>();

  function current() {
    const inherited = leases.getStore()?.get(client);

    if (inherited?.active) return inherited;
    const fiber = Fiber.getCurrent();

    return fiber && reservations.get(fiber)?.values().next().value;
  }

  function checked<A, E, R>(acquire: Effect.Effect<A, E, R>) {
    return Effect.suspend(() => {
      const held = current();

      if (!held?.active) return acquire;

      // ALS records ancestry. A detached child can legally queue while the owner commits.
      const watchdog = Effect.andThen(Effect.sleep(reentrancyTimeoutMs), () =>
        held.active
          ? Effect.die(
              new Error(
                `Cannot reacquire the SQLite connection: its enclosing lease is still active after ${reentrancyTimeoutMs} ms. Reuse the transaction context or detach independent work.`,
              ),
            )
          : Effect.never,
      );

      return Effect.raceFirst(acquire, watchdog);
    });
  }

  // Effect resumes the same fiber in pieces. Its tracer context hook scopes each
  // synchronous evaluation (including creating promises) without replacing the fiber.
  // An explicit replacement of Tracer.Tracer inside work must forward its context hook
  // to preserve ownership across subsequent promise callbacks.
  function bridge(tracer: Tracer.Tracer, owner: Lease): Tracer.Tracer {
    const inherited = new Map(leases.getStore()).set(client, owner);

    return {
      span: (options) => tracer.span(options),
      context: (primitive, fiber) => {
        const evaluate = () =>
          tracer.context ? tracer.context(primitive, fiber) : primitive["~effect/Effect/evaluate"](fiber);

        return owner.active && leases.getStore()?.get(client) !== owner ? leases.run(inherited, evaluate) : evaluate();
      },
    };
  }

  function owned<A, E, R>(work: Effect.Effect<A, E, R>) {
    return Effect.suspend(() => {
      if (leases.getStore()?.get(client)?.active) return work;
      const owner = { active: true };

      return work.pipe(
        Effect.updateService(Tracer.Tracer, (tracer) => bridge(tracer, owner)),
        Effect.ensuring(
          Effect.sync(() => {
            owner.active = false;
          }),
        ),
      );
    });
  }

  const reserve = Effect.gen(function* () {
    const owner = { active: true };
    const fiber = yield* Effect.fiber;
    const held = reservations.get(fiber) ?? new Set<Lease>();
    reservations.set(fiber, held);
    yield* Effect.acquireRelease(
      Effect.sync(() => held.add(owner)),
      () =>
        Effect.sync(() => {
          owner.active = false;
          held.delete(owner);
        }),
    );
    yield* Effect.updateServiceScoped(Tracer.Tracer, (tracer) => bridge(tracer, owner));
  });

  return { checked, owned, reserve, active: () => current()?.active === true };
}
