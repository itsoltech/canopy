import { expect, test } from "bun:test";
import { NewThreadComposerFocus } from "../src/lib/features/threads/new-thread-composer-focus.ts";

test("an existing editor receives focus after the New thread navigation completes", async () => {
  const focus = new NewThreadComposerFocus();
  const events = new EventTarget();
  const activation = new Event("click");
  const navigation = Promise.withResolvers<void>();
  const focused: string[] = [];
  const unbind = focus.bind(() => focused.push("existing editor"));

  focus.activate(activation, events, () => false);
  focus.navigate(activation, navigation.promise);
  expect(focused).toEqual([]);

  navigation.resolve();
  await navigation.promise;
  expect(focused).toEqual(["existing editor"]);

  unbind();
  focus.bind(() => focused.push("replacement editor"));
  expect(focused).toEqual(["existing editor"]);
});

test("an editor that becomes editable after navigation consumes the request once", async () => {
  const focus = new NewThreadComposerFocus();
  const events = new EventTarget();
  const activation = new Event("click");
  const drawerRestoration = new Event("focusin");
  const complete = Promise.resolve();
  const focused: string[] = [];

  focus.activate(activation, events, (event) => event === drawerRestoration);
  events.dispatchEvent(drawerRestoration);
  focus.navigate(activation, complete);
  await complete;

  const unbind = focus.bind(() => focused.push("ready editor"));
  unbind();
  focus.bind(() => focused.push("replacement editor"));
  expect(focused).toEqual(["ready editor"]);
});

test("moving focus before the composer is ready cancels the handoff", async () => {
  const focus = new NewThreadComposerFocus();
  const events = new EventTarget();
  const activation = new Event("click");
  const complete = Promise.resolve();
  const focused: string[] = [];

  focus.activate(activation, events, () => false);
  events.dispatchEvent(new Event("focusin"));
  focus.navigate(activation, complete);
  await complete;

  focus.bind(() => focused.push("ready editor"));
  expect(focused).toEqual([]);
  expect(focus.fromSidebar).toBe(true);
});

test("switching threads while the new editor loads discards the request", async () => {
  const focus = new NewThreadComposerFocus();
  const activation = new Event("click");
  const complete = Promise.resolve();
  const focused: string[] = [];

  focus.activate(activation, new EventTarget(), () => false);
  focus.navigate(activation, complete);
  await complete;

  focus.navigate(undefined, complete);
  focus.bind(() => focused.push("later editor"));
  expect(focused).toEqual([]);
});
