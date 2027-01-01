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
  type Form = { word: string; count: number; order: number };
  const singularForms = new Map<string, Form[]>();
  const adjectives = new Map<string, Form[]>();
  const add = (index: Map<string, Form[]>, key: string, form: Form) => {
    const forms = index.get(key);
    if (forms) forms.push(form);
    else index.set(key, [form]);
  };
  let order = 0;
  for (const [word, count] of counts) {
    const singular = word.replace(/s$/u, "");
    const form = { word, count, order: order++ };
    add(singularForms, singular, form);
    if (/ine$/u.test(singular)) add(adjectives, "ity:" + stem(word), form);
    if (/ological$/u.test(singular))
      add(adjectives, "ology:" + stem(word), form);
  }
  return (
    label: string,
  ): { count: number; variants: string[]; derivational: boolean } => {
    const tokens = words(label);
    const matches = tokens.map((token) => {
      const canonical = token.replace(/s$/u, "");
      const exact = singularForms.get(canonical) ?? [];
      // Require the complementary adjective ending, not merely a shared
      // root: authority must not match the ordinary word author.
      const ending = /ity$/u.test(canonical)
        ? "ity:"
        : /ology$/u.test(canonical)
          ? "ology:"
          : "";
      const variants = ending
        ? adjectives.get(ending + stem(token))
        : undefined;
      return variants
        ? [...exact, ...variants].sort((a, b) => a.order - b.order)
        : exact;
    });
    if (!tokens.length || matches.some((m) => !m.length))
      return { count: 0, variants: [], derivational: false };
    return {
      count: Math.min(
        ...matches.map((m) => m.reduce((n, form) => n + form.count, 0)),
      ),
      derivational: matches.some((m, i) =>
        m.some(
          ({ word }) =>
            word.replace(/s$/u, "") !== tokens[i]!.replace(/s$/u, ""),
        ),
      ),
      variants: [
        ...new Set(
          matches.flatMap((m, i) =>
            m.filter(({ word }) => word !== tokens[i]).map(({ word }) => word),
          ),
        ),
      ],
    };
  };
}
