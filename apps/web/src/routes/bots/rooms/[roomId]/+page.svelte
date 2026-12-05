<script lang="ts">
  import { page } from "$app/state";
  import RoomPage from "#lib/features/bot-rooms/RoomPage.svelte";
</script>

{#key page.params.roomId}<RoomPage roomId={page.params.roomId!} />{/key}
