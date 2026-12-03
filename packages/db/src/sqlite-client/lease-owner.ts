import { AsyncLocalStorage } from "node:async_hooks";
import { Effect, Tracer } from "effect";

/** Keep the owner across JS promise callbacks, including ones which start a fresh Effect runtime. */
export function sqliteLeaseOwner() {
  const storage = new AsyncLocalStorage<{ active: boolean }>();

  function checked<A, E, R>(acquire: Effect.Effect<A, E, R>) {
    return Effect.suspend(() => {
      if (storage.getStore()?.active)
        return Effect.die(
          new Error("Cannot reacquire the SQLite connection from its active lease. Reuse the transaction context."),
        );

      return acquire;
    });
  }

  // Effect resumes the same fiber in pieces. Its tracer context hook scopes each
  // synchronous evaluation (including creating promises) without replacing the fiber.
  function bridge(tracer: Tracer.Tracer, owner: { active: boolean }): Tracer.Tracer {
    return {
      span: (options) => tracer.span(options),
      context: (primitive, fiber) => {
        const evaluate = () =>
          tracer.context ? tracer.context(primitive, fiber) : primitive["~effect/Effect/evaluate"](fiber);

        return owner.active ? storage.run(owner, evaluate) : evaluate();
      },
    };
  }

  function owned<A, E, R>(work: Effect.Effect<A, E, R>) {
    return Effect.suspend(() => {
      if (storage.getStore()?.active) return work;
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
    yield* Effect.updateServiceScoped(Tracer.Tracer, (tracer) => bridge(tracer, owner));
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        owner.active = false;
      }),
    );
  });

  return { checked, owned, reserve };
}
