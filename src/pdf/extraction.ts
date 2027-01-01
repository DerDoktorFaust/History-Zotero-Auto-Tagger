import { finishWork, runWork } from "../cooperative.ts";
// The service has no Zotero globals. Native extraction and attachment discovery
// are supplied by the adapter, so the result contract can be tested independently.
export interface Publication {
  id: number;
  libraryID: number;
  key: string;
  title: string;
}

export interface PdfCandidate {
  modifiedAt?: number;
  dateModified?: string;
  id: number;
  libraryID: number;
  key: string;
  title: string;
  filename?: string;
  availability: "available" | "missing" | "unreadable" | "unsafe";
  sizeBytes: number | null;
  diagnostic?: string;
}
export interface AttachmentCandidate extends PdfCandidate {
  format: "pdf" | "epub" | "unsupported";
}

export type ExtractionErrorCode =
  | "no_pdf"
  | "unavailable_pdf"
  | "ambiguous_pdf"
  | "invalid_request"
  | "api_unavailable"
  | "invalid_response"
  | "password_required"
  | "invalid_pdf"
  | "empty_text"
  | "worker_error"
  | "cancelled";

export class ExtractionError extends Error {
  constructor(
    readonly code: ExtractionErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export interface PdfSource {
  discoverAttachments?(
    publication: Publication,
  ): Promise<AttachmentCandidate[]>;
  discover(publication: Publication): Promise<PdfCandidate[]>;
  extract(
    publication: Publication,
    attachment: PdfCandidate,
    maxPages: number | null,
  ): Promise<unknown>;
}

export interface StopSignal {
  readonly stopped: boolean;
}

export interface ExtractionResult {
  status: "success" | "failure" | "cancelled";
  publication: Publication;
  attachment: PdfCandidate | null;
  candidates: PdfCandidate[];
  requestedPages: number | null;
  text: string;
  extractedPages: number | null;
  totalPages: number | null;
  characterCount: number;
  wordCount: number;
  durationMs: number;
  nativeDurationMs: number | null;
  truncated: boolean | null;
  warnings: string[];
  error?: { code: ExtractionErrorCode; message: string };
}

export const LARGE_PDF_BYTES = 100 * 1024 * 1024;

export function isLargePdf(attachment: PdfCandidate): boolean {
  return (
    attachment.sizeBytes !== null && attachment.sizeBytes >= LARGE_PDF_BYTES
  );
}

export function isPageLimit(maxPages: unknown): maxPages is number | null {
  return (
    maxPages === null ||
    (typeof maxPages === "number" &&
      Number.isSafeInteger(maxPages) &&
      maxPages > 0)
  );
}

function validateNativeResponse(value: unknown): {
  text: string;
  extractedPages: number;
  totalPages: number;
} {
  if (typeof value !== "object" || value === null) {
    throw new ExtractionError(
      "invalid_response",
      "Unexpected PDF worker result.",
    );
  }
  const { text, extractedPages, totalPages } = value as Record<string, unknown>;
  if (
    typeof text !== "string" ||
    typeof extractedPages !== "number" ||
    typeof totalPages !== "number" ||
    !Number.isSafeInteger(extractedPages) ||
    !Number.isSafeInteger(totalPages) ||
    extractedPages < 0 ||
    totalPages < 1 ||
    extractedPages > totalPages
  ) {
    throw new ExtractionError(
      "invalid_response",
      "PDF worker returned invalid text or page counts.",
    );
  }
  return { text, extractedPages, totalPages };
}

// Count Unicode code points and approximate words without materializing arrays
// of all characters or words. Form feeds and newlines stay in the returned text.
export function textMetrics(text: string) {
  return finishWork(textMetricsWork(text));
}

function* textMetricsWork(text: string) {
  let characterCount = 0;
  let wordCount = 0;
  for (const character of text) {
    void character;
    if (++characterCount % 16384 === 0) yield;
  }
  for (const match of text.matchAll(
    /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’‐-][\p{L}\p{M}\p{N}]+)*/gu,
  )) {
    void match;
    if (++wordCount % 2048 === 0) yield;
  }
  return { characterCount, wordCount };
}

function classifyError(error: unknown): ExtractionError {
  if (error instanceof ExtractionError) return error;
  // Native errors may originate in a different Gecko compartment.
  const details =
    typeof error === "object" && error !== null
      ? (error as { name?: unknown; message?: unknown })
      : {};
  const signature = [
    details.name,
    details.message,
    typeof error === "string" ? error : "",
  ]
    .filter((value) => typeof value === "string")
    .join(" ");
  if (
    /PasswordException|password (?:required|incorrect|protected)|no password given/i.test(
      signature,
    )
  ) {
    return new ExtractionError(
      "password_required",
      "The PDF requires a password or the password is rejected. The installed native worker may not support password forwarding.",
    );
  }
  if (
    /InvalidPDFException|FormatError|XRefParseException|invalid pdf|invalid xref|pdf file is empty/i.test(
      signature,
    )
  ) {
    return new ExtractionError(
      "invalid_pdf",
      "The native worker could not parse the PDF.",
    );
  }
  if (
    /NotFoundError|NS_ERROR_FILE_NOT_FOUND|ENOENT|MissingPDFException|file not found/i.test(
      signature,
    )
  ) {
    return new ExtractionError(
      "unavailable_pdf",
      "The local PDF disappeared or cannot be found.",
    );
  }
  // Raw exceptions may include file paths, passwords or document content.
  return new ExtractionError(
    "worker_error",
    "Native PDF extraction failed. Check Zotero's local error console if needed.",
  );
}

function checkStopped(signal?: StopSignal): void {
  if (signal?.stopped) {
    throw new ExtractionError(
      "cancelled",
      "Extraction cancelled. No further work will be scheduled.",
    );
  }
}

export type ChoosePdf = (
  candidates: readonly PdfCandidate[],
  publication: Publication,
) => PdfCandidate | null | Promise<PdfCandidate | null>;

export interface ExtractionOptions {
  maxPages: number | null;
  signal?: StopSignal;
  choose?: ChoosePdf;
  confirmLarge?: (
    attachment: PdfCandidate,
    publication: Publication,
  ) => boolean;
}

export class PdfExtractionService {
  constructor(
    private readonly source: PdfSource,
    private readonly now: () => number = () => Date.now(),
  ) {}

  async extract(
    publication: Publication,
    options: ExtractionOptions,
  ): Promise<ExtractionResult> {
    const start = this.now();
    const result: ExtractionResult = {
      status: "failure",
      publication,
      attachment: null,
      candidates: [],
      requestedPages: options.maxPages,
      text: "",
      extractedPages: null,
      totalPages: null,
      characterCount: 0,
      wordCount: 0,
      durationMs: 0,
      nativeDurationMs: null,
      truncated: null,
      warnings: [],
    };
    try {
      if (!isPageLimit(options.maxPages)) {
        throw new ExtractionError(
          "invalid_request",
          "Specify a positive page limit or complete extraction.",
        );
      }
      checkStopped(options.signal);
      result.candidates = await this.source.discover(publication);
      checkStopped(options.signal);
      if (!result.candidates.length) {
        throw new ExtractionError(
          "no_pdf",
          "This publication has no PDF attachments.",
        );
      }
      const available = result.candidates.filter(
        (candidate) => candidate.availability === "available",
      );
      if (result.candidates.length > 1) {
        result.warnings.push(
          `${result.candidates.length} PDFs found, ${available.length} locally available. Only the selected PDF is extracted.`,
        );
      }
      for (const candidate of result.candidates) {
        if (candidate.availability !== "available") {
          result.warnings.push(
            `${candidate.title} [${candidate.key}]: ${candidate.diagnostic ?? "Local PDF unavailable."}`,
          );
        }
      }
      if (!available.length) {
        throw new ExtractionError(
          "unavailable_pdf",
          "No PDF attachment is locally available and safe to read.",
        );
      }
      let selected: PdfCandidate;
      if (available.length === 1 && available[0]) {
        selected = available[0];
      } else {
        if (!options.choose) {
          throw new ExtractionError(
            "ambiguous_pdf",
            "Multiple local PDFs require an explicit attachment choice.",
          );
        }
        const choice = await options.choose(available, publication);
        checkStopped(options.signal);
        if (!choice)
          throw new ExtractionError("cancelled", "PDF selection cancelled.");
        const match = available.find(
          (candidate) =>
            candidate.id === choice.id &&
            candidate.key === choice.key &&
            candidate.libraryID === choice.libraryID,
        );
        if (!match)
          throw new ExtractionError(
            "invalid_request",
            "The chosen PDF is not among the available attachments.",
          );
        selected = match;
      }
      result.attachment = selected;
      if (isLargePdf(selected)) {
        result.warnings.push(
          "Large PDF (at least 100 MiB). Native extraction reads the entire file even with a page limit.",
        );
        if (
          options.confirmLarge &&
          !options.confirmLarge(selected, publication)
        ) {
          throw new ExtractionError(
            "cancelled",
            "Large-PDF extraction cancelled.",
          );
        }
      }
      checkStopped(options.signal);
      const nativeStart = this.now();
      let raw: unknown;
      try {
        raw = await this.source.extract(
          publication,
          selected,
          options.maxPages,
        );
      } finally {
        result.nativeDurationMs = Math.max(
          0,
          Math.round(this.now() - nativeStart),
        );
      }
      // Never race the worker against a timeout or start a second extraction
      // while cancellation of the previous one is still only cooperative.
      checkStopped(options.signal);
      const response = validateNativeResponse(raw);
      const expected = Math.min(
        options.maxPages ?? response.totalPages,
        response.totalPages,
      );
      if (response.extractedPages > expected) {
        throw new ExtractionError(
          "invalid_response",
          "The PDF worker exceeded the requested page limit.",
        );
      }
      const metrics = await runWork(textMetricsWork(response.text), {
        check: () => checkStopped(options.signal),
      });
      Object.assign(result, response, metrics, {
        truncated: response.extractedPages < response.totalPages,
      });
      if (response.extractedPages < expected) {
        result.warnings.push("The worker returned fewer pages than requested.");
      }
      if (!/[^\s\p{Cc}\p{Cf}]/u.test(response.text)) {
        throw new ExtractionError(
          "empty_text",
          "No embedded text was returned for the extracted pages.",
        );
      }
      if (response.extractedPages === 0) {
        throw new ExtractionError(
          "invalid_response",
          "The worker returned text without any extracted pages.",
        );
      }
      if (result.wordCount < response.extractedPages * 5) {
        result.warnings.push(
          "Very sparse text (fewer than five approximate words per extracted page). Check the text layer manually.",
        );
      }
      if (/[\uFFFD\u0000]/u.test(response.text)) {
        result.warnings.push(
          "Replacement or NUL characters occur in the returned text. Verify encoding or OCR quality.",
        );
      }
      result.status = "success";
    } catch (error) {
      const failure = classifyError(error);
      result.status =
        failure.code === "cancelled" || options.signal?.stopped
          ? "cancelled"
          : "failure";
      result.error =
        result.status === "cancelled"
          ? {
              code: "cancelled",
              message:
                "Extraction cancelled. No further work will be scheduled.",
            }
          : { code: failure.code, message: failure.message };
    } finally {
      result.durationMs = Math.max(0, Math.round(this.now() - start));
    }
    return result;
  }
}

// The caller receives each result before scheduling the next. The loop itself
// retains no accumulated extracted texts. A stopped request drains the active worker.
export async function processSequentially(
  service: PdfExtractionService,
  publications: readonly Publication[],
  options: ExtractionOptions,
  onResult: (
    result: ExtractionResult,
    index: number,
  ) => boolean | Promise<boolean>,
): Promise<number> {
  let completed = 0;
  for (const [index, publication] of publications.entries()) {
    if (options.signal?.stopped) break;
    const result = await service.extract(publication, options);
    completed++;
    if (options.signal?.stopped) break;
    if (!(await onResult(result, index)) || result.status === "cancelled")
      break;
  }
  return completed;
}
