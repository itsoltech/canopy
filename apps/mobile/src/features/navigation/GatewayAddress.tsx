import { useState } from "react";
import { Text } from "react-native";
import { gatewayOrigin } from "../../api/client";
import { useSession } from "../../state/session";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { useColors, useTypography } from "../../ui/theme";

export function GatewayAddress({ manual, initial }: { manual: string | undefined; initial: string }) {
  const [editing, setEditing] = useState(false);

  return (
    <>
      <Button title="Edit address" size="sm" label="Edit gateway address" onPress={() => setEditing(true)} />
      <Sheet title="Gateway address" visible={editing} onClose={() => setEditing(false)}>
        {editing && <AddressForm manual={manual} initial={initial} onSaved={() => setEditing(false)} />}
      </Sheet>
    </>
  );
}

function AddressForm({
  manual,
  initial,
  onSaved,
}: {
  manual: string | undefined;
  initial: string;
  onSaved: () => void;
}) {
  const { changeAddress, pairingSignal, online } = useSession();
  const [value, setValue] = useState(manual ?? initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const c = useColors();
  const type = useTypography();

  async function save(address: string | undefined) {
    if (busy) return;
    let origin: string | undefined;

    try {
      if (address !== undefined) {
        if (!/^https:\/\/[^\s/?#@\\]+\/?$/i.test(address.trim())) throw new Error();
        origin = gatewayOrigin(address);
      }
    } catch {
      setError("Enter an HTTPS address and optional port. Leave out paths and credentials.");

      return;
    }

    setBusy(true);

    try {
      await changeAddress(origin, pairingSignal);
      onSaved();
    } catch {
      setBusy(false);
      setError("Could not save the address on this phone. Try again.");
    }
  }

  return (
    <>
      <Text style={[type.body, { color: c.text }]}>
        Use an address from Network access on your paired gateway. This phone tries it first and keeps the other routes.
      </Text>
      <Field
        label="HTTPS address"
        value={value}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        editable={!busy}
        placeholder="https://gateway.example.com:24443"
        onChangeText={(text) => {
          setValue(text);
          setError("");
        }}
      />
      <Text style={[type.small, { color: c.muted }]}>
        Canopy checks the certificate from pairing before sending requests.
      </Text>
      <Button
        title={online ? "Save and reconnect" : "Save address"}
        variant="primary"
        busy={busy}
        disabled={!value.trim()}
        onPress={() => void save(value)}
      />
      {!!error && <Notice error>{error}</Notice>}
      {manual && <Button title="Use automatic routes" disabled={busy} onPress={() => void save(undefined)} />}
    </>
  );
}
