import { isUuid } from "../store/uuid.ts";
import { connectorType } from "../connectors/catalog.ts";
import type { ConnectorPlan } from "./connector-request.ts";

/** Match the whole private request. Quoted passages, tool output and partial matches carry no authority. */
function directText(input: string) {
  if (input.length > 2400 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(input)) return "";

  return input
    .trim()
    .normalize("NFC")
    .replace(/^(?:proszę,? |prosze,? |please )/iu, "");
}

function literal(text: string) {
  const match = /^(?:"([^"]+)"|„([^”]+)”|“([^”]+)”|'([^']+)'|`([^`]+)`)[.!]?$/u.exec(text);

  if (match) return match.slice(1).find(Boolean)?.trim();

  if (!/^[\p{L}\p{N}_][\p{L}\p{N} _./+-]*$/u.test(text)) return;

  return text;
}

export function deletionTarget(input: string) {
  const match =
    /^(?:(?:usuń|usun|skasuj) (?:mi )?(?:wątek|watek)(?: o (?:nazwie|tytule))?|delete (?:the )?thread(?: (?:named|called))?) (.+)$/iu.exec(
      directText(input),
    );

  if (!match) return;

  const name = literal(match[1]!);

  if (!name || name.length > 200) return;

  if (/^(?:ten|tamten|wybrany|this|that|all|wszystkie|now|please|today|teraz|proszę|dzisiaj)[.!]?$/iu.test(match[1]!))
    return;

  return isUuid(name) ? { id: name.toLowerCase() } : { title: name.toLowerCase() };
}

export function requestedConnector(input: string, plan: ConnectorPlan) {
  const command = /^(?:dodaj|podłącz|podlacz|add|connect) (?:(?:mi|sobie) )?(.+)$/iu.exec(directText(input));

  if (!command || plan.transport !== "http") return false;

  const destination = command[1]!;
  const type = connectorType(plan.connectorType);

  if (type?.url) {
    const service = destination
      .replace(/^(?:konektor |connector )/iu, "")
      .replace(/[.!]$/u, "")
      .toLowerCase();

    return (
      plan.url === type.url && plan.auth === type.authKinds[0] && [type.id, type.name.toLowerCase()].includes(service)
    );
  }

  const server =
    /^(?:serwer MCP |MCP server |MCP )(?:(?:pod adresem|at) )?([^ ]+)(?: (?:o nazwie|pod nazwą|named|called) (.+))?$/iu.exec(
      destination,
    );

  if (!server || plan.connectorType !== "custom" || plan.auth !== "auto") return false;

  const url = server[1]!;

  if (url !== plan.url && url + "/" !== plan.url) return false;

  return !server[2] || literal(server[2]) === plan.name;
}
