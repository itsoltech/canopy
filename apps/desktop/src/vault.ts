import { safeStorage } from "electron";
import { readDesktopSecrets } from "./desktop-secrets.ts";
import { MissingDesktopVault, type Secrets } from "./runtime/config.ts";

export async function loadSecrets(directory: string): Promise<Secrets | null> {
  if (
    !(await safeStorage.isAsyncEncryptionAvailable()) ||
    (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")
  ) {
    throw new Error(
      "Canopy needs an unlocked OS keychain (Secret Service/KWallet on Linux). Enable it and reopen Canopy.",
    );
  }

  try {
    return await readDesktopSecrets(directory, safeStorage);
  } catch (error) {
    // Paired remote mode uses its own device vault. Enforce recovery when Local needs these keys.
    if (error instanceof MissingDesktopVault) return null;
    throw error;
  }
}
