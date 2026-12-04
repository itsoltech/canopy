// The generated types describe the C API. The WASM entry also exposes JavaScript image handles.
declare module "libheif-js/wasm-bundle" {
  export interface HeifPixels {
    width: number;
    height: number;
    data: Uint8ClampedArray;
  }

  interface HeifImage {
    get_width(): number;
    get_height(): number;
    display(pixels: HeifPixels, done: (result: HeifPixels | null) => void): void;
    free(): void;
  }

  const libheif: {
    ready?: PromiseLike<unknown>;
    HeifDecoder: new () => {
      decoder: { delete(): void } | null;
      decode(source: Uint8Array): HeifImage[];
    };
  };

  export default libheif;
}
