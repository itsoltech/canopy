import type { connectors } from "@canopy/contracts";
import { safeFailureDetail } from "@canopy/domain/failures";

/** The gateway supplies a public explanation and a separate, redacted diagnostic including the HTTP status. */
export function connectionMessage(error: connectors.ConnectorError) {
  const message = safeFailureDetail(error.message);

  return error.detail ? message.replace(/ \(\d{3}\)(?=\.)/, "") : message;
}

/** Temporary failures do not call for replacing the account's credentials. */
export function retryTest(error: connectors.ConnectorError) {
  return error.kind === "network" || error.kind === "timeout" || / \((?:429|5\d\d)\)\./.test(error.message);
}

const unconfirmed = {
  save: "Canopy couldn’t confirm the account change. Check Tool accounts before trying again.",
  authorize: "Canopy saved the account, but sign-in didn’t start. Check your connection and start sign-in again.",
  access: "Canopy couldn’t confirm the access change. Refresh the account before changing access again.",
  test: "Canopy couldn’t verify the connection. Check your network before testing again.",
  rename: "Canopy couldn’t confirm the new name. Check the account before renaming it again.",
  disconnect: "Canopy couldn’t confirm disconnection. Check the account status before trying again.",
  delete: "Canopy couldn’t confirm deletion. Check Tool accounts before trying again.",
};

export type AccountAction = keyof typeof unconfirmed;

/** A request failure is different from a completed test or sign-in. Never print an exception from a credentials form. */
export function accountProblem(action: AccountAction, failure?: { message: string; status?: number }) {
  if (!failure) return unconfirmed[action];

  switch (failure.message) {
    case "Connector changed; reload and try again":
      return "This account changed elsewhere. Refresh its settings before trying again.";
    case "Connector account not found":
      return "This account is no longer available. Check Tool accounts for another connection.";
    case "Choose a connector type and an account name (up to 80 characters)":
      return "The account name is invalid. Enter a name of up to 80 characters.";
    case "Unsupported connector transport or authentication":
      return "The server doesn’t support this connection method. Check the transport and sign-in method.";
    case "Too many connector grants":
      return "The access list is too long. Choose fewer projects or bots.";
    case "Update Canopy to change project access":
      return "This gateway can’t change project access. Update Canopy on the gateway.";
    case "Could not start OAuth. Check the server metadata.":
      return "Canopy couldn’t find the server’s sign-in settings. Check the server address.";
    case "Could not start OAuth. Check the OAuth client registration.":
    case "Could not start OAuth. Check the OAuth configuration.":
      return "Canopy couldn’t start sign-in. Check the registered app in Connectors.";
  }

  if (failure.status === 403 || failure.message === "Connector access denied")
    return "Canopy denied access to this account. Check its permissions in Connectors.";

  if (failure.status === 400 && action === "save")
    return "Canopy couldn’t accept the account settings. Check the server address and sign-in method.";

  return unconfirmed[action];
}
