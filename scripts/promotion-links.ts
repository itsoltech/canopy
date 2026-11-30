/** Only release-specific trailers and standard Git revert messages request a hold. */
export function promotionLinks(message: string) {
  const prs: number[] = [];
  const shas: string[] = [];

  for (const match of message.matchAll(/^Blocks-Promotion:[ \t]+#(\d+)[ \t]*$/gim)) prs.push(Number(match[1]));

  for (const match of message.matchAll(/^Blocks-Promotion:[ \t]+([a-f0-9]{7,40})[ \t]*$/gim))
    shas.push(match[1]!.toLowerCase());

  for (const match of message.matchAll(/^This reverts commit ([a-f0-9]{7,40})\.?[ \t]*$/gim))
    shas.push(match[1]!.toLowerCase());

  return { prs, shas };
}
