import { Button, Notice } from "../../ui/components";
import type { Vault } from "./usePersonalVault";

export function VaultStatus({ vault }: { vault: Vault }) {
  if (vault.unavailable) return <Notice>Reconnect to this bot’s computer to open the vault.</Notice>;

  if (vault.failed)
    return (
      <>
        <Notice error>Canopy could not load the vault. Check the connection.</Notice>
        <Button title="Retry" size="sm" onPress={vault.retry} />
      </>
    );

  if (!vault.data) return <Notice>Opening vault…</Notice>;

  return <Notice>This request is unavailable. Ask the bot for a new one.</Notice>;
}
