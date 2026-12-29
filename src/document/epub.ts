import type { StopSignal } from "../pdf/extraction.ts";
import { cancelled, type DocumentSection } from "./types.ts";

export interface EpubParser {
  getSectionDocuments(): AsyncIterable<{ href: string; doc: Document }>;
  getDocumentByReferenceType?(type: string): Promise<Document | null>;
  close(): void;
}
export type EpubOpen = (path: string) => EpubParser;
export class ProtectedEpubError extends Error {}

const contents =
  /^(?:table of contents|contents|inhaltsverzeichnis|inhalt)\s*$/i;
const backmatter =
  /^(?:bibliograph(?:y|ie)|references|works cited|literaturverzeichnis|quellenverzeichnis|index|register|personenregister|sachregister|selected bibliography)\s*$/i;
const frontmatter =
  /^(?:copyright|impressum|title page|titelblatt|advertisements?|publisher['’]s advertisements?)\s*$/i;

export function sectionKind(heading: string): DocumentSection["kind"] {
  if (contents.test(heading.trim())) return "contents";
  if (backmatter.test(heading.trim())) return "backmatter";
  if (frontmatter.test(heading.trim())) return "frontmatter";
  return "body";
}

// Detached XML documents are never inserted into a browsing context.
// Walk text nodes and retain structural paragraph breaks; exclude active
// content and non-publication text, without loading referenced resources.
export function sectionText(node: Node): string {
  if (node.nodeType === 3) return node.nodeValue ?? "";
  if (node.nodeType !== 1) return "";
  const name = (node as Element).localName.toLowerCase();
  if (
    [
      "script",
      "style",
      "noscript",
      "iframe",
      "object",
      "svg",
      "audio",
      "video",
    ].includes(name)
  )
    return "";
  const text = Array.from(node.childNodes, sectionText).join("");
  return /^(p|div|section|article|h[1-6]|li|br|tr|blockquote|pre|dt|dd|nav)$/.test(
    name,
  )
    ? "\n" + text + "\n"
    : text;
}

export async function extractEpub(
  path: string,
  open: EpubOpen,
  signal?: StopSignal,
) {
  if (signal?.stopped) throw cancelled();
  const reader = open(path);
  const sections: DocumentSection[] = [];
  const warnings: string[] = [];
  let count = 0;
  try {
    for await (const { href, doc } of reader.getSectionDocuments()) {
      if (signal?.stopped) throw cancelled();
      count++;
      const body = doc.querySelector("body");
      if (!body || doc.querySelector("parsererror") || doc.defaultView) {
        warnings.push(`EPUB spine entry ${count} was unreadable.`);
        continue;
      }
      const heading =
        body.querySelector("h1,h2,h3,h4,h5,h6")?.textContent?.trim() ||
        undefined;
      const text = sectionText(body)
        .replace(/[^\S\n]+/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
      if (!text) {
        warnings.push(`EPUB spine entry ${count} contained no readable text.`);
        continue;
      }
      const nav = Array.from(body.querySelectorAll("nav")).some(
        (el) =>
          el.getAttribute("role") === "doc-toc" ||
          el
            .getAttributeNS("http://www.idpf.org/2007/ops", "type")
            ?.split(/\s+/)
            .includes("toc"),
      );
      sections.push({
        id: `E${count}`,
        location: `EPUB spine section ${count} (${href})`,
        heading,
        kind: nav ? "contents" : sectionKind(heading ?? ""),
        text,
      });
    }
    // EPUB 2 guide references can identify a contents document independently
    // of its filename, heading or inclusion among the readable spine entries.
    if (
      reader.getDocumentByReferenceType &&
      !sections.some((s) => s.kind === "contents")
    ) {
      try {
        const toc = await reader.getDocumentByReferenceType("toc");
        const body = toc?.querySelector("body");
        if (body && !toc?.defaultView && !toc?.querySelector("parsererror")) {
          const text = sectionText(body)
            .replace(/[^\S\n]+/g, " ")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
          if (text) {
            const existing = sections.find((section) => section.text === text);
            if (existing) existing.kind = "contents";
            else
              sections.unshift({
                id: "ETOC",
                location: "EPUB guide table of contents",
                kind: "contents",
                text,
              });
          }
        }
      } catch {
        warnings.push(
          "The optional EPUB guide contents document was unreadable.",
        );
      }
    }
  } finally {
    reader.close();
  }
  if (!sections.length)
    throw new Error("No readable EPUB spine text was returned.");
  if (signal?.stopped) throw cancelled();
  return { sections, warnings };
}
