/** Return only the bounded context of a literal match. Keep the original case and avoid splitting UTF-16 pairs. */
export function messageExcerpt(value: string | null, phrase: string) {
  if (!value) return null;
  const text = value.normalize();
  const pattern = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const hit = new RegExp(pattern, "iu").exec(text);

  if (!hit) return null;
  const end = hit.index + hit[0].length;
  let left = Math.max(0, hit.index - 72);
  let right = Math.min(text.length, end + 72);

  if (left && /[\uDC00-\uDFFF]/.test(text[left]!)) left--;

  if (right < text.length && /[\uDC00-\uDFFF]/.test(text[right]!)) right++;

  return {
    before: (left ? "…" : "") + text.slice(left, hit.index),
    match: hit[0],
    after: text.slice(end, right) + (right < text.length ? "…" : ""),
  };
}
