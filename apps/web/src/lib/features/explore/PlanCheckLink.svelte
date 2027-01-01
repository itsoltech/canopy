<script lang="ts">
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { checkRequestHref, rememberCheckRequest } from "./message-check.ts";

  let { id, request, project }: { id?: string; request: string; project?: string | undefined } = $props();
</script>

<TextLink
  {id}
  href={checkRequestHref(request, project)}
  onclick={(event) => {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) rememberCheckRequest(request);
  }}>Plan a message check</TextLink
>
