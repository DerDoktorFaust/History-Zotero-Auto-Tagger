import { inferSourceRole } from "./roles.ts";
import {
  PdfExtractionService,
  isLargePdf,
  type PdfSource,
  type Publication,
  type AttachmentCandidate,
} from "../pdf/extraction.ts";
import {
  extractEpub,
  ProtectedEpubError,
  sectionKind,
  type EpubOpen,
} from "./epub.ts";
import {
  cancelled,
  type DocumentCandidate,
  type DocumentEvidence,
  type DocumentOptions,
  type DocumentSource,
  type DocumentSection,
  type AttachmentEvidence,
} from "./types.ts";

export interface EpubSource extends DocumentSource {
  resolveLocal(
    publication: Publication,
    attachment: DocumentCandidate,
  ): Promise<string>;
}

export function pdfSections(
  text: string,
  extractedPages: number | null,
): DocumentSection[] {
  const split = text.split("\f");
  // Native worker trims the joined string; blank first/last pages can obscure
  // offsets. Attribute physical pages only when separator count agrees.
  const reliable = split.length === extractedPages;
  return split
    .map((page, index) => {
      const trimmed = page.trim();
      const heading = /^[^\n]*/u.exec(trimmed)?.[0].trim() ?? "";
      return {
        id: `P${index + 1}`,
        location: reliable
          ? `Physical PDF page ${index + 1}`
          : `PDF extracted passage ${index + 1}`,
        kind: sectionKind(heading),
        text: trimmed,
      };
    })
    .filter((section) => section.text);
}

export class DocumentExtraction {
  constructor(
    private readonly pdf: PdfSource,
    private readonly epub: EpubSource,
    private readonly openEpub: EpubOpen,
  ) {}

  /** Lightweight existing inventory; never calls the PDF/EPUB text readers. */
  async inspectSources(
    publication: Publication,
  ): Promise<AttachmentCandidate[] | undefined> {
    return this.pdf.discoverAttachments?.(publication);
  }

  async extract(
    publication: Publication,
    options: DocumentOptions,
    format?: "epub",
  ): Promise<DocumentEvidence> {
    const start = Date.now(),
      warnings: string[] = [];
    const attachments: AttachmentEvidence[] = [];
    const check = () => {
      if (options.signal?.stopped) throw cancelled();
    };
    check();
    let discovered: AttachmentCandidate[] = [];
    try {
      if (this.pdf.discoverAttachments) {
        discovered = await this.pdf.discoverAttachments(publication);
        if (format) discovered = discovered.filter((c) => c.format === format);
      } else {
        // Pure/mock adapters and older hosts can supply the existing format-specific APIs.
        if (!format)
          try {
            discovered.push(
              ...(await this.pdf.discover(publication)).map((c) => ({
                ...c,
                format: "pdf" as const,
              })),
            );
          } catch {
            warnings.push(
              "PDF attachment discovery failed; EPUB discovery will still be attempted.",
            );
          }
        try {
          discovered.push(
            ...(await this.epub.discover(publication)).map((c) => ({
              ...c,
              format: "epub" as const,
            })),
          );
        } catch {
          warnings.push(
            "EPUB attachment discovery failed; other discovered files remain available.",
          );
        }
      }
    } catch {
      warnings.push(
        "The publication's direct attachment inventory could not be read.",
      );
    }
    check();
    const seen = new Set<string>();
    for (const candidate of discovered) {
      check();
      const identity = `${candidate.libraryID}:${candidate.key}`;
      const file: AttachmentEvidence = {
        attachment: candidate,
        status: "skipped",
        sections: [],
        role: {
          role: "uncertain",
          uncertain: true,
          reason: "Attachment not processed.",
        },
        warnings: [],
        extractionMs: 0,
        incomplete: true,
      };
      attachments.push(file);
      if (seen.has(identity)) {
        file.status = "duplicate";
        file.duplicateOf = identity;
        file.reason = "Repeated attachment identity in the direct inventory.";
        continue;
      }
      seen.add(identity);
      if (
        candidate.format === "unsupported" ||
        candidate.availability !== "available"
      ) {
        file.reason =
          candidate.diagnostic ??
          (candidate.format === "unsupported"
            ? "Unsupported attachment format; not opened."
            : "Attachment inaccessible locally.");
        continue;
      }
      const attachment: DocumentCandidate = {
        ...candidate,
        format: candidate.format,
      };
      if (isLargePdf(attachment) && options.unattended)
        file.warnings.push(
          "Unattended large-document extraction: automatically using local embedded text; unreadable content falls back to other attachments or metadata-only evidence.",
        );
      if (
        isLargePdf(attachment) &&
        !options.unattended &&
        !options.confirmLarge(attachment)
      ) {
        if (
          discovered.filter(
            (c) => c.format !== "unsupported" && c.availability === "available",
          ).length === 1
        )
          throw cancelled();
        file.reason =
          "Large-file access declined; other attachments will still be processed.";
        continue;
      }
      const began = Date.now();
      try {
        if (attachment.format === "pdf") {
          const service = new PdfExtractionService({
            discover: async () => [attachment],
            extract: (p, a, limit) => this.pdf.extract(p, a, limit),
          });
          const result = await service.extract(publication, {
            maxPages: null,
            signal: options.signal,
          });
          check();
          file.warnings.push(...result.warnings);
          if (result.status !== "success") {
            file.reason = result.error?.message ?? "PDF extraction failed.";
            file.status = "failed";
            continue;
          }
          file.sections = pdfSections(result.text, result.extractedPages);
          file.totalPdfPages = result.totalPages ?? undefined;
          file.incomplete = result.truncated !== false;
        } else {
          const path = await this.epub.resolveLocal(publication, attachment);
          const result = await extractEpub(path, this.openEpub, options.signal);
          check();
          file.sections = result.sections;
          file.warnings.push(...result.warnings);
          file.warnings.push(
            "EPUB coverage reflects readable spine documents. The native parser may skip unsupported or missing spine entries.",
          );
          file.incomplete = result.warnings.length > 0;
        }
        file.status = file.sections.some((s) => s.text.trim())
          ? "processed"
          : "failed";
        if (file.status === "failed")
          file.reason = "No readable embedded text was extracted.";
      } catch (error) {
        check();
        if (error instanceof Error && error.message === cancelled().message)
          throw error;
        file.status = "failed";
        file.reason =
          error instanceof ProtectedEpubError
            ? "Protected EPUB was not opened."
            : "Attachment extraction failed or was unsupported.";
      } finally {
        file.extractionMs = Date.now() - began;
      }
    }
    check();
    const readable = attachments.filter((f) => f.status === "processed");
    for (const file of attachments)
      file.role = inferSourceRole(
        publication,
        file.attachment,
        file.sections,
        file.status === "processed" && readable.length === 1,
      );
    // Compare whole normalized documents, never filenames or partial/repeated review descriptions.
    const contents = new Map<string, AttachmentEvidence>();
    const principalFirst =
      readable.length < 2
        ? []
        : [...readable].sort(
            (a, b) =>
              Number(["primary", "primary_portion"].includes(b.role.role)) -
              Number(["primary", "primary_portion"].includes(a.role.role)),
          );
    for (const file of principalFirst) {
      const signature = file.sections
        .map((s) => s.text)
        .join("\n")
        .normalize("NFC")
        .replace(/\s+/gu, " ")
        .trim();
      const previous = contents.get(signature);
      if (previous) {
        file.status = "duplicate";
        file.duplicateOf = `${previous.attachment.libraryID}:${previous.attachment.key}`;
        file.reason = "Identical extracted text; retained once as evidence.";
      } else contents.set(signature, file);
    }
    const processed = attachments.filter((f) => f.status === "processed");
    const multi = processed.length > 1;
    const sections = processed.flatMap((file) =>
      file.sections.map((section) =>
        multi
          ? {
              ...section,
              id: `A${file.attachment.libraryID}-${file.attachment.key}-${section.id}`,
              location: `${file.attachment.filename ?? file.attachment.title} [${file.attachment.libraryID}:${file.attachment.key}] — ${section.location}`,
            }
          : section,
      ),
    );
    for (const file of attachments) {
      warnings.push(
        ...file.warnings.map((w) =>
          multi ? `${file.attachment.key}: ${w}` : w,
        ),
      );
      if (file.status !== "processed")
        warnings.push(`${file.attachment.key}: ${file.reason ?? file.status}`);
      else if (
        file.role.uncertain &&
        (multi || !["primary", "primary_portion"].includes(file.role.role))
      )
        warnings.push(
          `${file.attachment.key}: attachment role uncertain (${file.role.role}).`,
        );
    }
    if (!processed.length)
      warnings.push(
        "No readable local PDF or EPUB evidence. Metadata-only evidence.",
      );
    const first =
      processed.find((f) => f.role.role === "primary") ?? processed[0];
    const formats = new Set(processed.map((f) => f.attachment.format));
    const source = !first
      ? "metadata-only"
      : formats.size > 1
        ? "mixed"
        : first.attachment.format === "epub"
          ? "epub"
          : "pdf";
    return {
      source,
      ...(first && first.attachment.format !== "unsupported"
        ? {
            attachment: {
              ...first.attachment,
              format: first.attachment.format,
            },
          }
        : {}),
      attachments,
      sections,
      extractionMs: Date.now() - start,
      warnings,
      incomplete:
        !processed.length ||
        attachments.some(
          (f) =>
            f.status !== "duplicate" &&
            (f.status !== "processed" || f.incomplete),
        ),
      ...(processed.length === 1 && first?.totalPdfPages !== undefined
        ? { totalPdfPages: first.totalPdfPages }
        : {}),
    };
  }
}
