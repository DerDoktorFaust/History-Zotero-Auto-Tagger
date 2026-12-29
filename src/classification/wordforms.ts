// Conservative English noun/adjective variants for candidate retrieval only.
// Never infer assignments or collapse ideological schools via -ism/-ist.
function words(text: string): string[] {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}]{4,}/gu) ?? []
  );
}
function stem(word: string): string {
  let value = word.replace(/s$/u, "");
  if (/olog(?:y|ical)$/u.test(value))
    value = value.replace(/olog(?:y|ical)$/u, "olog");
  else if (/ity$/u.test(value)) value = value.slice(0, -3);
  else if (/ine$/u.test(value)) value = value.slice(0, -1);
  return value.length >= 6 ? value : word;
}
export function sourceWordForms(text: string) {
  const counts = new Map<string, number>();
  for (const word of words(text)) counts.set(word, (counts.get(word) ?? 0) + 1);
  return (
    label: string,
  ): { count: number; variants: string[]; derivational: boolean } => {
    const tokens = words(label);
    const matches = tokens.map((token) =>
      [...counts].filter(([word]) => {
        const singular = word.replace(/s$/u, "");
        const canonical = token.replace(/s$/u, "");
        if (singular === canonical) return true;
        // Require the complementary adjective ending, not merely a shared
        // root: authority must not match the ordinary word author.
        return (
          stem(word) === stem(token) &&
          ((/ity$/u.test(canonical) && /ine$/u.test(singular)) ||
            (/ology$/u.test(canonical) && /ological$/u.test(singular)))
        );
      }),
    );
    if (!tokens.length || matches.some((m) => !m.length))
      return { count: 0, variants: [], derivational: false };
    return {
      count: Math.min(...matches.map((m) => m.reduce((n, [, c]) => n + c, 0))),
      derivational: matches.some((m, i) =>
        m.some(
          ([word]) => word.replace(/s$/u, "") !== tokens[i]!.replace(/s$/u, ""),
        ),
      ),
      variants: [
        ...new Set(
          matches.flatMap((m, i) =>
            m.filter(([w]) => w !== tokens[i]).map(([w]) => w),
          ),
        ),
      ],
    };
  };
}
