import { Option, Schema } from "effect";

const Harness = Schema.Literals(["claude", "codex", "grok", "antigravity"]);
const Id = Schema.String.check(Schema.isPattern(/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/));
const Model = Schema.String.check(Schema.isPattern(/^[\w][\w.:/@+()[\]-]{0,199}$/));
const ModelList = Schema.Array(Model).check(Schema.isMaxLength(2000));

const Account = Schema.Struct({
  type: Schema.Literal("account"),
  harness: Harness,
  instance: Id,
  label: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  home: Schema.String.check(Schema.isMaxLength(1024)),
  accent: Schema.String.check(Schema.isPattern(/^(?:#[0-9a-f]{6})?$/i)),
  enabled: Schema.Boolean,
  favorites: ModelList,
  hidden: ModelList,
  custom: Schema.Array(Model).check(Schema.isMaxLength(100)),
});

const Scope = { directory: Schema.String.check(Schema.isMaxLength(4096)) };

const Worktree = Schema.Struct({
  type: Schema.Literal("worktree"),
  ...Scope,
  field: Schema.Literals(["defaultMode", "location", "startFromRemote", "branchPrefix"]),
  value: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(1024)),
});

const Setting = Schema.Union([
  Worktree,
  Account,
  Schema.Struct({
    type: Schema.Literals(["model", "generation"]),
    ...Scope,
    harness: Harness,
    instance: Schema.Union([Id, Schema.Literal("")]),
    model: Model,
    effort: Schema.String.check(Schema.isPattern(/^(?:[a-z][a-z0-9_-]{0,39})?$/)),
  }),
  Schema.Struct({
    type: Schema.Literal("permission"),
    ...Scope,
    mode: Schema.Literals(["ask", "accept_edits"]),
  }),
  Schema.Struct({
    type: Schema.Literal("title"),
    ...Scope,
    instructions: Schema.String.check(Schema.isMaxLength(4000)),
  }),
]);

export type T3Account = typeof Account.Type;

export type T3Setting = typeof Setting.Type;

export type T3Worktree = typeof Worktree.Type;

export type T3Preference = Exclude<T3Setting, T3Account | T3Worktree>;

export const validT3Setting = Schema.is(Setting);
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Setting));
export const parseT3Setting = (text: string) => Option.getOrUndefined(decode(text));
