<script lang="ts">
  import { modelFormat } from "@canopy/domain/thread-files";
  import { parseObject, str } from "@canopy/domain/json";
  import type { ModelView } from "@canopy/domain/model-view";
  import ModelPreview from "../model/ModelPreview.svelte";
  import { connect } from "./bridge.ts";

  let command = $state.raw<ModelView>();
  let change = $state.raw<ModelView>();
  const format = modelFormat(str(parseObject(document.getElementById("appearance")?.textContent ?? "")["name"]));

  const readResource = connect((next, delta) => {
    command = next;
    change = delta;
  });

  // Identifiers and real workspace paths stay on the native side.
  const target = { threadId: "", path: "./model." + format };

  const root = readResource("").then((content) => ({
    content,
    readResource,
    size: BigInt(content.length),
    sha256: "",
  }));
</script>

{#await root}
  <p role="status" class="grid h-full place-items-center text-sm text-muted">Opening the 3D model…</p>
{:then file}
  {#if format}
    <ModelPreview {file} {format} {target} src="" {command} {change} />
  {/if}
{:catch}
  <p role="alert" class="p-4 text-sm text-muted">
    Could not load the model. Check the connection, then reload the file.
  </p>
{/await}
