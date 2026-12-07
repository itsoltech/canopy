import { getContext, setContext } from "svelte";

const key = Symbol("pull-request-writes");

/**
 * Why the pull request panel can't change the pull request (the Threads module is off), or undefined when it can.
 * Comment, review, merge and CI controls hide while it is set; the panel says why once.
 */
export function provideWritesOff(reason: () => string | undefined): void {
  setContext(key, reason);
}

export function useWritesOff(): () => string | undefined {
  return getContext<(() => string | undefined) | undefined>(key) ?? (() => undefined);
}
