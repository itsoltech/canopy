export type MacSqliteAsset = { kind: "embedded" | "desktop"; path: string };

// Replaced when building a gateway for macOS.
export const bundledSqlite: MacSqliteAsset | undefined = undefined;
