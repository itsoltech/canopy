import { dlopen, ptr } from "bun:ffi";

export type MacSessionState = "locked" | "off_console" | "on_console" | "unknown";

export type MacSessionReader = () => MacSessionState;

/** A lock transition seen by any tool invalidates earlier window proofs, even after a relock. */
export class MacSessionMonitor {
  #last: MacSessionState | undefined;
  #revision = 0;

  constructor(private readonly sample: MacSessionReader) {}

  get revision() {
    return this.#revision;
  }

  readonly read = () => {
    const state = this.sample();

    if (state !== this.#last) {
      this.#last = state;
      this.#revision++;
    }

    return state;
  };
}

function loadSessionReader(): MacSessionReader {
  const { symbols: cg } = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", {
    CGSessionCopyCurrentDictionary: { args: [], returns: "ptr" },
  });

  const { symbols: cf } = dlopen("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation", {
    CFStringCreateWithCString: { args: ["ptr", "ptr", "u32"], returns: "ptr" },
    CFDictionaryGetValue: { args: ["ptr", "ptr"], returns: "ptr" },
    CFBooleanGetTypeID: { args: [], returns: "u64" },
    CFGetTypeID: { args: ["ptr"], returns: "u64" },
    CFBooleanGetValue: { args: ["ptr"], returns: "u8" },
    CFRelease: { args: ["ptr"], returns: "void" },
  });

  const utf8 = 0x08000100; // kCFStringEncodingUTF8
  const boolean = cf.CFBooleanGetTypeID();

  function flag(dictionary: NonNullable<ReturnType<typeof cg.CGSessionCopyCurrentDictionary>>, name: string) {
    const bytes = Buffer.from(name + "\0");
    const key = cf.CFStringCreateWithCString(null, ptr(bytes), utf8);

    if (!key) return;

    try {
      const value = cf.CFDictionaryGetValue(dictionary, key);

      if (!value || cf.CFGetTypeID(value) !== boolean) return;

      return cf.CFBooleanGetValue(value) !== 0;
    } finally {
      cf.CFRelease(key);
    }
  }

  return () => {
    const dictionary = cg.CGSessionCopyCurrentDictionary();

    if (!dictionary) return "off_console";

    try {
      // A switched-away session can also report a lock. Require console ownership first.
      const onConsole = flag(dictionary, "kCGSSessionOnConsoleKey");

      if (onConsole === undefined) return "unknown";

      if (!onConsole) return "off_console";

      // The lock hint may be absent. Console presence is never proof of authentication.
      return flag(dictionary, "CGSSessionScreenIsLocked") ? "locked" : "on_console";
    } finally {
      cf.CFRelease(dictionary);
    }
  };
}

let native: MacSessionReader | undefined;

function readMacSession(): MacSessionState {
  try {
    native ??= loadSessionReader();

    return native();
  } catch {
    // Older systems may lack a symbol. Leave native access checks to Agent Desktop.
    native = () => "unknown";

    return "unknown";
  }
}

export function macSessionReader(platform: NodeJS.Platform = process.platform): MacSessionReader | undefined {
  return platform === "darwin" ? readMacSession : undefined;
}
