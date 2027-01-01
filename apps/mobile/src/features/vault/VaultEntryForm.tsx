import { useState } from "react";
import { View } from "react-native";
import type { bots } from "@canopy/contracts";
import { Button, Field, Notice, Segmented } from "../../ui/components";
import { Swap } from "../../ui/MotionViews";
import { fieldName, fieldsFor, grantOptions, httpsSite, kinds, isProfile, plausibleOrigin } from "./fields";
import type { Vault } from "./usePersonalVault";

type FormProps = {
  vault: Vault;
  request?: bots.VaultRequest;
  onSaved: () => void;
};

export function VaultEntryForm({ vault, request, onSaved }: FormProps) {
  const [kind, setKind] = useState(request?.operation ?? "login");
  const [name, setName] = useState("");
  const [site, setSite] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const analytics = kind === "plausible";
  const consent = request && grantOptions(request.operation);
  const origin = request?.origin ?? (analytics ? plausibleOrigin : httpsSite(site));
  const fields = fieldsFor(kind).filter((field) => !request || request.fields.includes(field));
  const sparse = !request && isProfile(kind);
  const filled = fields.filter((field) => values[field]?.trim());

  const duplicate = vault.data?.entries.some(
    (entry) => entry.kind === kind && entry.origin === origin && entry.name === name.trim(),
  );

  const complete = name.trim() && origin && !duplicate && (sparse ? filled.length : filled.length === fields.length);

  async function save() {
    if (!origin || !complete) return;
    const payload = Object.fromEntries(filled.map((field) => [field, values[field]!]));
    setValues({});

    const saved = await vault.run({
      action: consent?.save ?? "save",
      kind,
      name: name.trim(),
      origin,
      values: payload,
    });

    if (saved) onSaved();
  }

  return (
    <>
      {!request && (
        <Segmented
          wrap
          options={kinds}
          value={kind}
          onChange={(next) => {
            if (vault.busy || next === kind) return;
            setKind(next);
            setValues({});
          }}
        />
      )}
      <Field
        label="Entry name"
        maxLength={80}
        editable={!vault.busy}
        value={name}
        onChangeText={setName}
        placeholder="No private details"
      />
      {duplicate && <Notice error>This name is already in use for this site. Choose another name.</Notice>}
      {!request && (
        <Field
          label="Website"
          maxLength={2048}
          placeholder="https://example.com"
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="off"
          editable={!analytics && !vault.busy}
          value={analytics ? plausibleOrigin : site}
          onChangeText={setSite}
        />
      )}
      {!!site && !origin && <Notice>Enter the HTTPS address without a path, such as https://example.com.</Notice>}
      <Swap value={kind} style={{ gap: 16 }}>
        {sparse && <Notice>Fill in at least one field. Leave out card and bank details.</Notice>}
        {analytics && <Notice>Only you can see the site ID here. Enter the domain you track in Plausible.</Notice>}
        {fields.map((field) => (
          <Field
            key={field}
            label={fieldName(field)}
            placeholder={field === "site_id" ? "example.com" : undefined}
            value={values[field] ?? ""}
            onChangeText={(text) => setValues((current) => ({ ...current, [field]: text }))}
            secureTextEntry={field === "password" || field === "api_key"}
            autoComplete="off"
            importantForAutofill="no"
            autoCorrect={false}
            autoCapitalize="none"
            spellCheck={false}
            editable={!vault.busy}
            maxLength={field === "site_id" ? 253 : field === "api_key" ? 1024 : 2048}
          />
        ))}
      </Swap>
      <View style={{ gap: 8 }}>
        {!!vault.error && <Notice error>{vault.error}</Notice>}
        <Button
          variant="primary"
          title={consent?.saveLabel ?? "Save entry"}
          multiline
          disabled={vault.locked || !complete}
          busy={vault.busy}
          onPress={() => void save()}
        />
      </View>
    </>
  );
}
