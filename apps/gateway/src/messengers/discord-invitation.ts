/** Only a direct, standalone request can grant the owner's consent for this call. */
export function isDiscordInvitation(text: string) {
  if (text.length > 200) return false;

  const command = text
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ł", "l")
    .replace(/\s+/gu, " ")
    .replace(/[.!?]+$/, "");

  if (command === "/join-channel") return true;

  const polish = command.replace(/^(?:hej,? |prosze,? )/, "").replace(/,? prosze$/, "");
  const english = command.replace(/^(?:(?:can|could) you )?(?:please )?/, "").replace(/,? please$/, "");

  return (
    /^(?:dolacz|wejdz|wbij|(?:czy )?mozesz dolaczyc)(?: prosze)? do mnie na discord(?:a|zie)?$/.test(polish) ||
    /^(?:dolacz|wejdz|wbij) na (?:moj )?kanal glosowy na discord(?:a|zie)?$/.test(polish) ||
    /^join (?:me on discord|my discord (?:voice )?channel|my voice channel on discord)$/.test(english)
  );
}

export interface DiscordInvitation {
  userId: string;
  guildId?: string;
  botName?: string;
  sent: number;
}
