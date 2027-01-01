import type { ui } from "@canopy/contracts";
import * as SecureStore from "expo-secure-store";
import type { MobileConnection } from "../api/routes";
import { isGatewayAddress } from "../api/client";

export type MobilePushPreference = "on" | "off";

export type ServerMigrationNotice = Pick<ui.ServerSqliteMigration, "installationId" | "databaseDirectory" | "docker">;

export interface DeviceSession extends MobileConnection {
  gatewayUrl: string;
  deviceId: string;
  deviceName: string;
  lastThreadProjectId?: string;
  moduleOrder?: string;
  mobilePush?: MobilePushPreference;
  voiceConsentVersion?: string;
  pendingServerMigration?: ServerMigrationNotice;
  token: string;
}

const key = "canopy.device.v1";

export async function hasSavedSession() {
  return (await SecureStore.getItemAsync(key)) !== null;
}

function isDeviceSession(value: unknown): value is DeviceSession {
  return (
    !!value &&
    typeof value === "object" &&
    (!("lastThreadProjectId" in value) || typeof value.lastThreadProjectId === "string") &&
    (!("moduleOrder" in value) || typeof value.moduleOrder === "string") &&
    (!("pendingServerMigration" in value) ||
      (!!value.pendingServerMigration &&
        typeof value.pendingServerMigration === "object" &&
        "installationId" in value.pendingServerMigration &&
        typeof value.pendingServerMigration.installationId === "string" &&
        "databaseDirectory" in value.pendingServerMigration &&
        typeof value.pendingServerMigration.databaseDirectory === "string" &&
        "docker" in value.pendingServerMigration &&
        typeof value.pendingServerMigration.docker === "boolean")) &&
    (!("mobilePush" in value) || value.mobilePush === "on" || value.mobilePush === "off") &&
    (!("voiceConsentVersion" in value) || typeof value.voiceConsentVersion === "string") &&
    "gatewayUrl" in value &&
    typeof value.gatewayUrl === "string" &&
    "deviceId" in value &&
    typeof value.deviceId === "string" &&
    "deviceName" in value &&
    typeof value.deviceName === "string" &&
    "token" in value &&
    typeof value.token === "string" &&
    "fingerprint" in value &&
    typeof value.fingerprint === "string" &&
    /^[a-f0-9]{64}$/.test(value.fingerprint) &&
    (!("manualAddress" in value) || isGatewayAddress(value.manualAddress)) &&
    "addresses" in value &&
    Array.isArray(value.addresses) &&
    (!("detectedTailscaleAddresses" in value) ||
      (Array.isArray(value.detectedTailscaleAddresses) &&
        value.detectedTailscaleAddresses.length <= 32 &&
        value.detectedTailscaleAddresses.every(isGatewayAddress))) &&
    value.addresses.length > 0 &&
    value.addresses.length <= 32 &&
    value.addresses.every(isGatewayAddress)
  );
}

export async function loadSession(): Promise<DeviceSession | null> {
  const raw = await SecureStore.getItemAsync(key);

  if (!raw) return null;
  const value: unknown = JSON.parse(raw);

  if (!isDeviceSession(value))
    throw new Error(
      "This pairing needs a computer certificate. Open Settings → Devices on your computer and pair this phone again.",
    );

  return value;
}

export const saveSession = (value: DeviceSession) =>
  SecureStore.setItemAsync(key, JSON.stringify(value), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });

export const deleteSession = () => SecureStore.deleteItemAsync(key);

/** Serialize route saves and unpairing so an old save cannot restore a forgotten token. */
export class SessionPersistence {
  #current: DeviceSession | null = null;
  #writing: Promise<void> = Promise.resolve();

  async load() {
    this.#current = await loadSession();

    return this.#current;
  }

  save(value: DeviceSession) {
    return this.#serial(async () => {
      await saveSession(value);
      this.#current = value;
    });
  }

  update(deviceId: string, connection: MobileConnection) {
    return this.#serial(async () => {
      const current = this.#current;

      if (!current || current.deviceId !== deviceId) return;

      // An automatic save queued before the edit must not bring the previous preference back.
      const lastAddress = connection.manualAddress === current.manualAddress ? connection.lastAddress : undefined;

      const next = {
        ...current,
        ...connection,
        manualAddress: current.manualAddress,
        lastAddress,
        gatewayUrl: lastAddress ?? current.manualAddress ?? connection.addresses[0] ?? current.gatewayUrl,
      };

      await saveSession(next);
      this.#current = next;
    });
  }

  rememberAddress(deviceId: string, manualAddress: string | undefined) {
    return this.#serial(async () => {
      const current = this.#current;

      if (!current || current.deviceId !== deviceId) throw new Error("Pairing changed");
      const next = { ...current, manualAddress, gatewayUrl: manualAddress ?? current.addresses[0]! };
      delete next.lastAddress;

      await saveSession(next);
      this.#current = next;
    });
  }

  rememberModules(deviceId: string, moduleOrder: string) {
    return this.#serial(async () => {
      const current = this.#current;

      if (!current || current.deviceId !== deviceId || current.moduleOrder === moduleOrder) return;
      const next = { ...current, moduleOrder };
      await saveSession(next);
      this.#current = next;
    });
  }

  rememberThreadProject(deviceId: string, lastThreadProjectId: string) {
    return this.#serial(async () => {
      const current = this.#current;

      if (!current || current.deviceId !== deviceId || current.lastThreadProjectId === lastThreadProjectId) return;
      const next = { ...current, lastThreadProjectId };
      await saveSession(next);
      this.#current = next;
    });
  }

  rememberServerMigration = (deviceId: string, notice: ServerMigrationNotice | undefined) =>
    this.#serial(async () => {
      const current = this.#current;
      const previous = current?.pendingServerMigration;

      if (!current || current.deviceId !== deviceId) return;

      if (
        previous?.installationId === notice?.installationId &&
        previous?.docker === notice?.docker &&
        previous?.databaseDirectory === notice?.databaseDirectory
      )
        return;

      const next = { ...current };

      if (notice)
        next.pendingServerMigration = {
          installationId: notice.installationId,
          docker: notice.docker,
          databaseDirectory: notice.databaseDirectory,
        };
      else delete next.pendingServerMigration;
      await saveSession(next);
      this.#current = next;
    });

  rememberMobilePush = (deviceId: string, mobilePush: MobilePushPreference | undefined) =>
    this.#serial(async () => {
      const current = this.#current;

      if (!current || current.deviceId !== deviceId || current.mobilePush === mobilePush) return;
      const next = { ...current, mobilePush };
      await saveSession(next);
      this.#current = next;
    });

  rememberVoiceConsent = (deviceId: string, version: string | undefined) =>
    this.#serial(async () => {
      const current = this.#current;

      if (!current || current.deviceId !== deviceId) throw new Error("Pairing changed");
      const next = { ...current };

      if (version) next.voiceConsentVersion = version;
      else delete next.voiceConsentVersion;
      await saveSession(next);
      this.#current = next;
    });

  forget() {
    this.#current = null;

    return this.#serial(async () => {
      await deleteSession();
      this.#current = null;
    });
  }

  #serial(run: () => Promise<void>) {
    const next = this.#writing.then(run, run);
    this.#writing = next.catch(() => {});

    return next;
  }
}
