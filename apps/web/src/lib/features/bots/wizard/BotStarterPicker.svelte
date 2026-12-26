<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import InsetList from "#lib/shared/ui/InsetList.svelte";
  import MascotFace from "../components/MascotFace.svelte";
  import { botStarters, type BotStarter } from "./starters.ts";

  let {
    current,
    onchoose,
    class: className,
  }: {
    current: BotStarter | undefined;
    onchoose: (starter: BotStarter) => void;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  const settings = useSettings();
</script>

<InsetList label="Bot roles" class={className}>
  {#each botStarters as starter (starter.slug)}
    <li class="p-1">
      <Button
        variant="ghost"
        class="w-full"
        data-guide={starter.slug === "personal" ? "bot-role" : undefined}
        aria-label={starter.label}
        aria-describedby={settings.tipsEnabled ? `${id}-${starter.slug}` : undefined}
        aria-current={current === starter ? "true" : undefined}
        data-autofocus={starter === (current ?? botStarters[0]) || undefined}
        onclick={() => onchoose(starter)}
      >
        <MascotFace shape={starter.shape} color={starter.color} alive={false} class="size-10" />
        <span class="grid min-w-0 flex-1 gap-0.5 py-1 text-left whitespace-normal">
          <span class="text-ink">{starter.label}</span>
          {#if settings.tipsEnabled}
            <span id="{id}-{starter.slug}" class="text-sm/5 font-normal text-pretty text-muted">
              {starter.slug === "custom" ? "Start with your own instructions." : starter.examples[0]}
            </span>
          {/if}
        </span>
        <Icon name={current === starter ? "check" : "chevron-right"} />
      </Button>
    </li>
  {/each}
</InsetList>
