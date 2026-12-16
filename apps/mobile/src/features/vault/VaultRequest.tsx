import { memo, useState } from "react";
import { Text, View } from "react-native";
import type { bots } from "@canopy/contracts";
import { Alert, Button, Notice, Sheet } from "../../ui/components";
import { confirm } from "../../ui/Confirm";
import { Icon } from "../../ui/Icon";
import { Swap } from "../../ui/MotionViews";
import { PickerRow } from "../../ui/Picker";
import { useColors, useTypography, weightedFont } from "../../ui/theme";
import { SettingsGroup } from "../settings/SettingsGroup";
import { ChatCard } from "../bots/ChatCard";
import { checkout, fieldList, grantOptions, kindName, matchesRequest, usesBrowser, validAccess } from "./fields";
import { BrowserConsent, BrowserGrant } from "./BrowserAccess";
import { usePersonalVault, type Vault } from "./usePersonalVault";
import { VaultEntryForm } from "./VaultEntryForm";
import { VaultStatus } from "./VaultStatus";

interface Props {
  botId: string;
  botName: string;
  requestId: string;
  disabled: boolean;
}

interface Decision {
  vault: Vault;
  request: bots.VaultRequest;
  onClose: () => void;
}

const statuses = new Map([
  ["granted", "Access granted until you revoke it"],
  ["reported", "You reported this payment. Canopy can’t verify it with your bank."],
  ["declined", "Request declined"],
  ["revoked", "Access revoked"],
  ["expired", "Request expired"],
]);

function DecisionStatus({ vault, request }: Pick<Decision, "vault" | "request">) {
  if (usesBrowser(request.operation) && request.status === "granted") {
    const grant = vault.data?.grants.find(
      (item) => item.id === request.id && item.botId === request.botId && item.operation === request.operation,
    );

    return grant ? (
      <BrowserGrant grant={grant} />
    ) : (
      <Notice>Check this bot’s access in Bot details → Manage vault.</Notice>
    );
  }

  return <Notice>{statuses.get(request.status) ?? "Check this request on the bot’s computer."}</Notice>;
}

function RequestSummary({ request, botName }: { request: bots.VaultRequest; botName: string }) {
  const c = useColors();
  const t = useTypography();

  const title =
    request.operation === "payment"
      ? `${request.amount} ${request.currency} · ${request.merchant}`
      : kindName(request.operation);

  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
        <View style={{ height: t.body.lineHeight, justifyContent: "center" }}>
          <Icon name="lock-closed" color={c.muted} />
        </View>
        <Text style={[t.body, weightedFont(t.body.fontFamily, "semibold"), { flex: 1, color: c.text }]}>{title}</Text>
      </View>
      <Text style={[t.small, { color: c.soft }]}>{request.origin}</Text>
      <Text style={[t.body, { color: c.text }]}>
        {botName} · {request.purpose}
      </Text>
      {!!request.fields.length && <Text style={[t.small, { color: c.soft }]}>{fieldList(request.fields)}</Text>}
    </View>
  );
}

export const VaultRequestCard = memo(function VaultRequestCard({
  botId,
  botName,
  requestId,
  disabled,
  open,
}: Props & { open: (id: string) => void }) {
  const vault = usePersonalVault(botId, disabled, requestId);
  const { request } = vault;

  return (
    <ChatCard>
      {!botId ? (
        <Notice>Open this chat on the bot’s computer to review the request.</Notice>
      ) : !request || vault.failed || vault.unavailable ? (
        <VaultStatus vault={vault} />
      ) : (
        <>
          <RequestSummary request={request} botName={botName} />
          <Swap value={request.status} style={{ minHeight: 32, justifyContent: "center" }}>
            {request.status === "pending" ? (
              <Button
                size="sm"
                title={request.operation === "payment" ? "Review payment" : "Review access"}
                disabled={vault.locked}
                onPress={() => open(requestId)}
              />
            ) : (
              <DecisionStatus vault={vault} request={request} />
            )}
          </Swap>
        </>
      )}
    </ChatCard>
  );
});

function Payment({ vault, request, onClose }: Decision) {
  const c = useColors();
  const t = useTypography();
  const url = checkout(request);

  async function reportPaid() {
    if (await vault.run({ action: "report_paid" })) onClose();
  }

  function report() {
    confirm({
      title: "Report payment?",
      description: `${request.merchant} · ${request.amount} ${request.currency}\n${request.origin}\n${request.purpose}\n\nOnly report a payment you made. Canopy shares your report with the bot. Canopy can’t verify the payment with your bank.`,
      confirm: "Report payment",
      danger: false,
      action: () => void reportPaid(),
    });
  }

  if (!url) return <Notice error>Canopy can’t open this checkout address. Ask the bot for a new request.</Notice>;

  return (
    <>
      {[
        ["Payment method", request.method],
        ["Terms", request.terms],
        ["Checkout", url],
      ].map(([label, detail]) => (
        <View key={label} style={{ gap: 4 }}>
          <Text style={[t.small, { color: c.muted }]}>{label}</Text>
          <Text style={[t.body, { color: c.text }]}>{detail}</Text>
        </View>
      ))}
      <Alert tone="warning">Check the seller, amount and terms at checkout. If anything changes, don’t pay.</Alert>
      <Button
        title="Open checkout"
        icon="arrow-top-right-on-square"
        variant="primary"
        disabled={vault.locked}
        onPress={() => void vault.run("checkout")}
      />
      <Notice>
        You pay the seller directly. Canopy can’t make or verify payments. Your login access stays the same.
      </Notice>
      {!!vault.error && <Notice error>{vault.error}</Notice>}
      <Button title="Report payment" disabled={vault.locked} onPress={report} />
    </>
  );
}

function Access({ vault, request, onClose }: Decision) {
  const consent = grantOptions(request.operation);
  const matches = vault.data?.entries.filter((entry) => matchesRequest(entry, request)) ?? [];
  const [selected, setSelected] = useState(matches.length ? undefined : "");
  const entry = matches.find((item) => item.id === selected);

  async function grant() {
    if (entry && (await vault.run({ action: consent.action, entryId: entry.id }))) onClose();
  }

  if (!validAccess(request))
    return <Notice error>Canopy can’t grant this access. Ask the bot for a new request.</Notice>;

  return (
    <>
      {usesBrowser(request.operation) ? (
        <BrowserConsent request={request} />
      ) : (
        <>
          <Notice>
            The bot can only read visitor counts and page views for this site. Your API key stays private.
          </Notice>
          <Notice>
            Access lasts until you revoke it in Bot details → Manage vault. Payments need separate approval.
          </Notice>
        </>
      )}
      {matches.length > 0 && (
        <SettingsGroup title="Choose an entry">
          <View accessibilityRole="radiogroup" accessibilityLabel="Vault entry">
            {[...matches, { id: "", name: "Add a new entry" }].map((item) => (
              <PickerRow
                key={item.id}
                checkable="radio"
                selected={selected === item.id}
                option={{ label: item.name, value: item.id, wrapLabel: true, disabled: vault.busy }}
                onPress={() => setSelected(item.id)}
              />
            ))}
          </View>
        </SettingsGroup>
      )}
      {selected === "" || !matches.length ? (
        <VaultEntryForm vault={vault} request={request} onSaved={onClose} />
      ) : (
        <>
          {!!vault.error && <Notice error>{vault.error}</Notice>}
          <Button
            title={consent.label}
            disabled={!entry || vault.locked}
            variant="primary"
            onPress={() => void grant()}
          />
        </>
      )}
    </>
  );
}

export function VaultRequestSheet({ botId, botName, requestId, disabled, onClose }: Props & { onClose: () => void }) {
  const vault = usePersonalVault(botId, disabled, requestId);
  const { request } = vault;
  const payment = request?.operation === "payment";

  async function decline() {
    if (await vault.run({ action: "decline" })) onClose();
  }

  return (
    <Sheet visible title={payment ? "Review payment" : "Review access"} onClose={onClose}>
      {!request || vault.unavailable || vault.failed ? (
        <VaultStatus vault={vault} />
      ) : (
        <>
          <RequestSummary request={request} botName={botName} />
          {request.status !== "pending" ? (
            <DecisionStatus vault={vault} request={request} />
          ) : (
            <>
              {payment ? (
                <Payment vault={vault} request={request} onClose={onClose} />
              ) : (
                <Access
                  key={JSON.stringify([request.operation, request.origin, request.fields, request.purpose])}
                  vault={vault}
                  request={request}
                  onClose={onClose}
                />
              )}
              <Button title="Decline" variant="ghost" disabled={vault.locked} onPress={() => void decline()} />
            </>
          )}
        </>
      )}
    </Sheet>
  );
}
