import { useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { SkeletonScope } from "../../ui/Skeleton";
import { Redirect, router } from "expo-router";
import { CameraView, useCameraPermissions } from "expo-camera";
import * as Device from "expo-device";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { ScreenScroll } from "../../ui/ScreenScroll";
import { KeyboardViewport } from "../../ui/KeyboardViewport";
import { readPairingQr } from "../../api/client";
import { routedMobileClient } from "../../api/routes";
import { pinnedTransport } from "../../api/pinned";
import { useSession } from "../../state/session";
import { useUsagePing } from "../../state/usage-ping";
import { Button, Field, Notice } from "../../ui/components";
import { AppIcon, mobileApp } from "../../ui/AppIcon";
import { styles, useColors } from "../../ui/theme";
import { useScannerBack } from "./useScannerBack";
import { UsagePingSettings } from "../settings/UsagePingSettings";
import { PairExamples } from "../explore/Welcome";

function usePairing() {
  const { session, ready, pair, error: sessionError } = useSession();
  const [gatewayUrl, setUrl] = useState("");
  const [fingerprint, setFingerprint] = useState("");
  const [addresses, setAddresses] = useState<string[]>([]);
  const [code, setCode] = useState("");
  const [name, setName] = useState(Device.deviceName ?? (Platform.OS === "ios" ? "My iPhone" : "My Android"));
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const scanLock = useRef(false);
  const submitting = useRef(false);
  useScannerBack(scanning, setScanning);

  async function scan() {
    setError("");
    const granted = permission?.granted || (await requestPermission()).granted;

    if (!granted) {
      setError("Camera permission is needed to scan a QR code. You can enter the code below instead.");

      return;
    }

    scanLock.current = false;
    setScanning(true);
  }

  function scanned(data: string) {
    if (scanLock.current) return;
    scanLock.current = true;
    setScanning(false);

    try {
      const qr = readPairingQr(data);
      setUrl(qr.addresses[0]!);
      setAddresses(qr.addresses);
      setFingerprint(qr.fingerprint);
      setCode(qr.code);
      setError("");
    } catch {
      setError("Scan the pairing QR code from Canopy → Settings → Devices.");
    }
  }

  async function connect() {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");

    try {
      const client = routedMobileClient({
        connection: {
          fingerprint: fingerprint.replace(/[\s:]/g, "").toLowerCase(),
          addresses: [...new Set([gatewayUrl, ...addresses])],
        },
        transport: pinnedTransport,
      });

      const response = await client.pairing.exchangeMobilePairing(
        { code, name, platform: Platform.OS },
        { timeoutMs: 15_000 },
      );

      if (!response.device || !response.deviceToken) throw new Error("Invalid pairing response");

      if (response.routes) client.update(response.routes);

      // Persist before navigation. A storage failure must not leave the UI pretending it is paired.
      try {
        await pair({
          gatewayUrl: client.connection().lastAddress ?? gatewayUrl.trim().replace(/\/$/, ""),
          deviceId: response.device.id,
          deviceName: response.device.name,
          token: response.deviceToken,
          ...client.connection(),
        });
      } catch {
        // Exchange is single-use. Revoke the credential if secure storage failed.
        await routedMobileClient({
          connection: client.connection(),
          token: response.deviceToken,
          transport: pinnedTransport,
        })
          .api.unpairMobileDevice({}, { timeoutMs: 5000 })
          .catch(() => undefined);
        throw new Error("Could not save the token securely. Create a new pairing code and try again.");
      }

      setCode("");
      router.replace("/");
    } catch (e) {
      setError(
        e instanceof TypeError
          ? "Cannot reach this computer. Connect to the same Wi-Fi or VPN and try again."
          : e instanceof Error
            ? e.message
            : "Pairing failed. Create a new code in Settings → Devices on a paired device.",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return {
    session,
    ready,
    sessionError,
    gatewayUrl,
    fingerprint,
    setFingerprint,
    setUrl,
    code,
    setCode,
    name,
    setName,
    scanning,
    setScanning,
    error,
    setError,
    busy,
    scan,
    scanned,
    connect,
  };
}

export default function PairScreen() {
  const c = useColors();
  const { saving: savingUsagePing } = useUsagePing();

  const {
    session,
    ready,
    sessionError,
    gatewayUrl,
    fingerprint,
    setFingerprint,
    setUrl,
    code,
    setCode,
    name,
    setName,
    scanning,
    setScanning,
    error,
    setError,
    busy,
    scan,
    scanned,
    connect,
  } = usePairing();

  if (session) return <Redirect href="/" />;
  const canPair = gatewayUrl.trim() && fingerprint.trim() && code.trim() && name.trim();

  return (
    <ScreenFrame>
      <KeyboardViewport>
        <SkeletonScope loading={!ready}>
          <ScreenScroll
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          >
            <View style={[styles.row, { gap: 12 }]}>
              <AppIcon size={44} />
              <View style={{ flex: 1 }}>
                <Text style={[styles.heading, { color: c.text }]}>{mobileApp.displayName}</Text>
                <Text style={[styles.meta, { color: c.muted }]}>Connect to your gateway</Text>
              </View>
            </View>
            <View style={{ gap: 4 }}>
              <Text style={[styles.heading, { color: c.text }]}>Pair with your Canopy</Text>
              <Text style={[styles.body, { color: c.muted }]}>
                On your computer, open Settings → Devices → Pair a phone. Use the same Wi-Fi or VPN.
              </Text>
            </View>
            {(error || sessionError) && <Notice error>{error || sessionError}</Notice>}
            {scanning ? (
              <View style={{ gap: 12 }}>
                <CameraView
                  style={{ height: 280, borderRadius: 16, overflow: "hidden" }}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
                  onBarcodeScanned={({ data }) => scanned(data)}
                  onMountError={() => {
                    setScanning(false);
                    setError("Camera unavailable. Enter the pairing code below.");
                  }}
                />
                <Button title="Cancel scan" onPress={() => setScanning(false)} />
              </View>
            ) : (
              <Button variant="primary" title="Scan pairing QR code" onPress={() => void scan()} disabled={busy} />
            )}
            {!scanning && <PairExamples />}
            <Text style={[styles.label, { color: c.text }]}>Enter pairing details manually</Text>
            <Field
              label="Gateway HTTPS address"
              value={gatewayUrl}
              onChangeText={setUrl}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://computer:port"
              editable={!busy}
            />
            <Field
              label="Certificate fingerprint"
              value={fingerprint}
              onChangeText={setFingerprint}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Scan QR or paste the SHA-256 fingerprint"
              editable={!busy}
            />
            <Field
              label="Pairing code"
              value={code}
              onChangeText={setCode}
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="ABCD-EF23-4567-89AB"
              maxLength={24}
              editable={!busy}
            />
            <Field label="Device name" value={name} onChangeText={setName} maxLength={100} editable={!busy} />
            <UsagePingSettings disabled={busy} />
            <Button
              title="Pair this phone"
              onPress={() => void connect()}
              disabled={!canPair || savingUsagePing}
              busy={busy}
            />
            <Text style={[styles.meta, { color: c.muted }]}>
              Your device key stays in encrypted storage. Revoke access in Settings → Devices on another paired device.
            </Text>
            <Button
              title="View open-source licenses"
              variant="text"
              onPress={() => router.push("/open-source-licenses")}
            />
          </ScreenScroll>
        </SkeletonScope>
      </KeyboardViewport>
    </ScreenFrame>
  );
}
