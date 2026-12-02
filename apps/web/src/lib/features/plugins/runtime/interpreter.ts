import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import {
  DefaultIntrinsics,
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSHandle,
  type QuickJSContext,
} from "quickjs-emscripten-core";
import { guestBootstrap } from "./guest.ts";
import { fitsUtf8, RESULT_BYTES } from "./protocol.ts";

const WASM_PAGE = 64 * 1024;
const WASM_INITIAL_BYTES = 16 * 1024 * 1024;
const WASM_MAX_BYTES = 24 * 1024 * 1024;
const VM_HEAP_BYTES = 8 * 1024 * 1024;
const VM_STACK_BYTES = 192 * 1024;
const START_CPU_MS = 250;
const CALL_CPU_MS = 40;
const CALL_CPU_PER_SECOND_MS = 180;
const CALL_CPU_BURST_MS = 100;

export class PluginTimeout extends Error {}

function readHandle(result: ReturnType<QuickJSContext["evalCode"]>): QuickJSHandle {
  if (result.error) {
    // Guest exceptions can have arbitrary content and accessors. Never unwrap, stringify or log them.
    result.error.dispose();
    throw new Error();
  }

  return result.value;
}

export async function createInterpreter(source: string) {
  const engine = await newQuickJSWASMModuleFromVariant(
    newVariant(variant, {
      wasmMemory: new WebAssembly.Memory({
        initial: WASM_INITIAL_BYTES / WASM_PAGE,
        maximum: WASM_MAX_BYTES / WASM_PAGE,
      }),
    }),
  );

  let deadline = 0;
  let interrupted = false;
  let callBudget = CALL_CPU_BURST_MS;
  let lastCall = performance.now();

  const runtime = engine.newRuntime({
    memoryLimitBytes: VM_HEAP_BYTES,
    maxStackSizeBytes: VM_STACK_BYTES,
    interruptHandler: () => {
      interrupted ||= performance.now() >= deadline;

      return interrupted;
    },
  });

  const vm = runtime.newContext({ intrinsics: { ...DefaultIntrinsics, Date: false, Proxy: false } });

  function run<T>(budget: number, execute: () => T): T {
    deadline = performance.now() + budget;
    interrupted = false;
    let value: T;

    try {
      value = execute();

      if (runtime.hasPendingJob()) throw new Error();
    } catch (cause) {
      if (interrupted || performance.now() >= deadline) throw new PluginTimeout();
      throw cause;
    }

    if (interrupted || performance.now() >= deadline) throw new PluginTimeout();

    return value;
  }

  const invoke = run(START_CPU_MS, () => {
    using bootstrap = readHandle(vm.evalCode(guestBootstrap, "bootstrap.js", { type: "global" }));
    using register = vm.getProp(bootstrap, "register");
    readHandle(vm.evalCode(source, "plugin.js", { type: "global" })).dispose();
    readHandle(vm.callFunction(register, vm.undefined)).dispose();

    return vm.getProp(bootstrap, "invoke");
  });

  // The worker is dedicated to this interpreter. Worker termination releases all retained VM handles.
  return (name: string, input: string): string => {
    const now = performance.now();
    callBudget = Math.min(CALL_CPU_BURST_MS, callBudget + ((now - lastCall) * CALL_CPU_PER_SECOND_MS) / 1000);
    const budget = Math.min(CALL_CPU_MS, callBudget);

    try {
      return run(budget, () => {
        using handler = vm.newString(name);
        using json = vm.newString(input);
        using result = readHandle(vm.callFunction(invoke, vm.undefined, handler, json));
        const text = vm.getString(result);

        if (!fitsUtf8(text, RESULT_BYTES)) throw new Error();

        return text;
      });
    } finally {
      lastCall = performance.now();
      callBudget -= lastCall - now;
    }
  };
}
