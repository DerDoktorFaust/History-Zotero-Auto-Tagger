import type { ExtractionResult, PdfCandidate } from "./extraction.ts";

export function attachmentLabel(candidate: PdfCandidate): string {
  const size =
    candidate.sizeBytes === null
      ? ""
      : ` · ${(candidate.sizeBytes / 1048576).toFixed(1)} MiB`;
  const filename =
    candidate.filename && candidate.filename !== candidate.title
      ? ` — ${candidate.filename}`
      : "";
  return `${candidate.title}${filename} [${candidate.key}]${size}`;
}

/** The display preview is bounded; the extraction result itself stays intact. */
export function formatExtraction(result: ExtractionResult): string {
  const lines = [
    `Publication: ${result.publication.title} [${result.publication.key}]`,
    `PDF: ${result.attachment ? attachmentLabel(result.attachment) : "None selected"}`,
    `Mode: ${result.requestedPages === null ? "Complete PDF" : `First ${result.requestedPages} pages`}`,
    `Status: ${result.status}`,
    `Elapsed: ${(result.durationMs / 1000).toFixed(2)} s`,
    `Native request: ${result.nativeDurationMs === null ? "—" : (result.nativeDurationMs / 1000).toFixed(2) + " s"}`,
    `Extracted/total pages: ${result.extractedPages ?? "—"} / ${result.totalPages ?? "—"}`,
    `Characters: ${result.characterCount.toLocaleString()} · Approximate words: ${result.wordCount.toLocaleString()}`,
    `Truncated: ${result.truncated === null ? "unknown" : result.truncated ? "yes" : "no"}`,
  ];
  if (result.candidates.length > 1) {
    lines.push(
      "PDF candidates:",
      ...result.candidates.map(
        (candidate) =>
          `• ${attachmentLabel(candidate)} — ${candidate.availability}`,
      ),
    );
  }
  if (result.error) lines.push(`Error: ${result.error.message}`);
  for (const warning of result.warnings) lines.push(`Warning: ${warning}`);
  if (result.text && result.status !== "cancelled") {
    // Show at most 600 Unicode characters to avoid a large modal or a broken
    // surrogate pair. This display-only representation leaves the text intact.
    let preview = "";
    let count = 0;
    for (const character of result.text) {
      if (count++ === 600) {
        preview += "…";
        break;
      }
      preview += character;
    }
    lines.push("", "Text preview (first 600 characters at most):", preview);
  }
  return lines.join("\n");
}
