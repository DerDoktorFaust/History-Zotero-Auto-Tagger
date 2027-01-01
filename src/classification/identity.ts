import type { VocabularyEngine } from "../vocabulary/engine.ts";
import { principalPassage, type Passage } from "./evidence.ts";

/** Resolve declined first adjectives against vocabulary nominatives. */
export function titleAdjectiveVariants(title: string): string[] {
  const adjective =
    /(\b(?:im|in dem|in der|während des|während der|unter dem|zur zeit des|zur zeit der)\s+)(\p{L}{3,}?(?:en|em|es)\b)( \p{L}{3,}?(?:en|em|es)\b)?/giu;
  return [
    ...new Set([
      title,
      ...["er", "es", "e"].flatMap((ending) =>
        [false, true].map((pair) =>
          title.replace(
            adjective,
            (_match, prefix: string, first: string, second = "") =>
              prefix +
              first.slice(0, -2) +
              ending +
              (pair && second ? second.slice(0, -2) + ending : second),
          ),
        ),
      ),
    ]),
  ];
}

/** Typographic/OCR normalization only: no edit distance or phonetic matching. */
export function normalizeIdentity(text: string): string {
  return text
    .normalize("NFKC")
    .replace(/\u00ad/gu, "")
    .replace(/([\p{L}])-\s*\n\s*(?=[\p{L}])/gu, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}
const contains = (text: string, name: string) =>
  ` ${normalizeIdentity(text)} `.includes(` ${normalizeIdentity(name)} `);

/** Verify the identity in the passages cited for a positive judgment. The
 * adjudicator still decides whether the place is a substantive subject. */
export function citedGeographyIdentity(
  engine: VocabularyEngine,
  id: string,
  cited: readonly Passage[],
): boolean {
  return cited.some((p) => {
    if (
      !principalPassage(p) ||
      p.publicationForm ||
      p.source?.retrievalEligible === false ||
      (p.source && p.source.attribution !== "parent_publication") ||
      !["title", "abstract", "body"].includes(p.kind) ||
      /\b(?:bibliography|bibliographies|bibliographie|references|footnotes|endnotes|copyright)\b/iu.test(
        `${p.location} ${p.section ?? ""}`,
      )
    )
      return false;
    const prose = p.text
      .replace(
        /\b(?:[Ll]ake|[Rr]iver) +\p{Lu}[\p{L}-]+|\b\p{Lu}[\p{L}-]+ +(?:[Rr]iver|[Ll]ake)\b/gu,
        (name) => " ".repeat(name.length),
      )
      .split(/(?<=[.!?;])\s+/u);
    return prose.some(
      (sentence) =>
        !/\b(?:published|publisher|printed|copyright|bibliography|ISBN|doi|affiliation|correspondence)\b|©/iu.test(
          sentence,
        ) &&
        engine.retrieval
          .matchSpans(sentence)
          .some(
            (span) =>
              span.kind !== "contextual" &&
              span.candidateTermIds.length === 1 &&
              span.candidateTermIds[0] === id,
          ),
    );
  });
}

/** Parenthetical entity kinds are vocabulary disambiguators, not required
 * prose spellings. A city name needs urban context; imperial adjectives alone
 * cannot establish a city identity. This supplements a positive judgment only. */
export function corroborateCity(
  engine: VocabularyEngine,
  id: string,
  refs: readonly string[],
  passages: readonly Passage[],
) {
  const term = engine.get(id);
  if (term?.facet !== "geography" || !/\(city\)$/iu.test(term.label)) return;
  const name = term.label.replace(/\s*\(city\)$/iu, "");
  const eligible = passages.filter(
    (p) =>
      principalPassage(p) &&
      !p.publicationForm &&
      !/\b(?:published|publisher|copyright|bibliography|ISBN|doi)\b/iu.test(
        p.text,
      ) &&
      p.source?.retrievalEligible !== false &&
      ["title", "abstract", "body"].includes(p.kind) &&
      !/\b(?:bibliography|references|footnotes|endnotes)\b/iu.test(
        `${p.location} ${p.section ?? ""}`,
      ),
  );
  const urban = (text: string) =>
    /\b(?:city|urban|streets?|neighbourhoods?|neighborhoods?|palaces?|municipal|cityscape|residents|buildings|temples?|circus|mausole\w*)\b/iu.test(
      text,
    );
  const grounded = eligible.filter((p) => {
    if (!contains(p.text, name) || !urban(p.text)) return false;
    const text = normalizeIdentity(p.text),
      n = normalizeIdentity(name);
    const at = text.indexOf(n),
      before = text.slice(Math.max(0, at - 35), at),
      after = text.slice(at + n.length, at + n.length + 100);
    return (
      /\b(?:in|at|city of|streets of|palace of) $/u.test(before) ||
      /^(?: s)? (?:city|urban|streets?|palace|buildings|temples|circus|mausole)/u.test(
        after,
      ) ||
      (!/\b(?:empire|imperial|provinces)\b/iu.test(p.text) && urban(p.text))
    );
  });
  if (grounded.some((p) => refs.includes(p.id)))
    return { valid: true, added: [] as string[] };
  const anchor = grounded.find((p) =>
    eligible.some(
      (q) =>
        refs.includes(q.id) &&
        contains(q.text, name) &&
        urban(q.text + " " + p.text) &&
        q.section &&
        q.section === p.section,
    ),
  );
  return { valid: !!anchor, added: anchor ? [anchor.id] : [] };
}

export function personIdentityRefs(
  engine: VocabularyEngine,
  id: string,
  passages: readonly Passage[],
): string[] {
  return engine.get(id)?.facet === "person"
    ? personIdentitySearch(engine, passages)(id)
    : [];
}

/** Normalize principal passages once when checking multiple person terms. */
export function personIdentitySearch(
  engine: VocabularyEngine,
  passages: readonly Passage[],
) {
  const eligible = passages
    .filter(
      (p) =>
        principalPassage(p) &&
        p.source?.retrievalEligible !== false &&
        ["title", "abstract", "body"].includes(p.kind),
    )
    .map((p) => ({ id: p.id, text: ` ${normalizeIdentity(p.text)} ` }));
  return (id: string): string[] => {
    const term = engine.get(id);
    if (term?.facet !== "person") return [];
    const names = [term.label, ...term.aliases]
      .map((name) => ({ name, normalized: normalizeIdentity(name) }))
      .filter(
        ({ name, normalized }) =>
          normalized.includes(" ") || name === term.label,
      )
      .map(({ normalized }) => ` ${normalized} `);
    const refs: string[] = [];
    for (const p of eligible)
      if (names.some((name) => p.text.includes(name))) refs.push(p.id);
    return refs;
  };
}

/** Supplement a positive judgment only when cited prose names the same person.
 * A surname is resolved by full-name evidence and no competing full identity. */
export function corroboratePerson(
  engine: VocabularyEngine,
  id: string,
  refs: readonly string[],
  passages: readonly Passage[],
) {
  const identity = personIdentityRefs(engine, id, passages);
  if (refs.some((ref) => identity.includes(ref)))
    return { valid: true, added: [] as string[] };
  if (!identity.length) return { valid: false, added: [] as string[] };
  const term = engine.get(id)!;
  const surname = normalizeIdentity(term.label).split(" ").at(-1)!;
  // Regnal numerals alone never resolve a short name.
  const shortNames = [
    ...term.aliases,
    ...(!/^[ivxlcdm]+$/u.test(surname) ? [surname] : []),
  ].filter((name) => normalizeIdentity(name).length >= 4);
  const named = passages.some(
    (p) =>
      refs.includes(p.id) &&
      p.source?.retrievalEligible !== false &&
      ["title", "abstract", "body"].includes(p.kind) &&
      shortNames.some((name) => contains(p.text, name)),
  );
  const competing = engine
    .facet("person")
    .some(
      (other) =>
        other.id !== id &&
        shortNames.some(
          (name) =>
            contains(other.label, name) ||
            other.aliases.some(
              (alias) => normalizeIdentity(alias) === normalizeIdentity(name),
            ),
        ) &&
        personIdentityRefs(engine, other.id, passages).length > 0,
    );
  return {
    valid: named && !competing,
    added: named && !competing ? identity.slice(0, 1) : [],
  };
}
