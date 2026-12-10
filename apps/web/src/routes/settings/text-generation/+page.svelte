<script lang="ts">
  import AccountConfigNotices from "#lib/features/computers/AccountConfigNotices.svelte";
  import TextGenerationFields from "#lib/features/settings/TextGenerationFields.svelte";
</script>

<div class="settings-stack">
  <TextGenerationFields />

  <AccountConfigNotices section="textGeneration" />
</div>
