import {
  ExtractionError,
  isPageLimit,
  type PdfCandidate,
  type PdfSource,
  type Publication,
  type AttachmentCandidate,
} from "../pdf/extraction.ts";
import { isPublication } from "../selection.ts";
import type { BibliographicItem } from "./api.ts";

/** Narrow, runtime-checked subset of the installed Zotero 11 item API. */
export interface NativeItem extends BibliographicItem {
  readonly dateModified?: string;
  readonly parentID?: number | false;
  readonly attachmentPath?: string;
  getAttachments?(includeTrashed?: boolean): number[];
  isPDFAttachment?(): boolean;
  isEPUBAttachment?(): boolean;
  isFileAttachment?(): boolean;
  fileExistsCached?(): boolean | null;
  fileExists?(): Promise<boolean>;
  getFilePathAsync?(): Promise<string | false>;
}

export interface PdfHost {
  Items?: { getAsync(id: number): Promise<NativeItem | false | undefined> };
  PDFWorker?: {
    getFullText(
      id: number,
      maxPages: number | null,
      isPriority: boolean,
    ): Promise<unknown>;
  };
}

export interface LocalFiles {
  stat(
    path: string,
  ): Promise<{ type: string; size: number; lastModified?: number }>;
}

function unavailableApi(): ExtractionError {
  return new ExtractionError(
    "api_unavailable",
    "The expected Zotero 11 item or PDF worker API is unavailable. Check plugin compatibility.",
  );
}

function identityMatches(
  item: NativeItem,
  identity: { id: number; libraryID: number; key: string },
): boolean {
  return (
    item.id === identity.id &&
    item.libraryID === identity.libraryID &&
    item.key === identity.key
  );
}

export function publicationIdentity(item: BibliographicItem): Publication {
  return {
    id: item.id,
    libraryID: item.libraryID,
    key: item.key,
    title: item.getDisplayTitle().trim() || "(Untitled publication)",
  };
}

function localFilename(item: NativeItem): string | undefined {
  // Derive a display filename from modern stored path metadata only. Do not
  // invoke additional native getters or legacy path migration to label a file.
  const path = item.attachmentPath;
  if (
    typeof path !== "string" ||
    path.startsWith("AAAA") ||
    /^[a-z]+:\/\//iu.test(path)
  )
    return undefined;
  return (
    path
      .replace(/^storage:/u, "")
      .split(/[/\\]/u)
      .pop() || undefined
  );
}

export class ZoteroAttachmentSource {
  constructor(
    protected readonly host: PdfHost,
    private readonly files: LocalFiles,
    private readonly format: "pdf" | "epub",
  ) {}

  private async getItem(id: number): Promise<NativeItem | false | undefined> {
    if (typeof this.host.Items?.getAsync !== "function") throw unavailableApi();
    return this.host.Items.getAsync(id);
  }

  private async getPublication(publication: Publication): Promise<NativeItem> {
    const item = await this.getItem(publication.id);
    if (!item || !identityMatches(item, publication) || !isPublication(item)) {
      throw new ExtractionError(
        "invalid_request",
        "The selected publication is no longer available.",
      );
    }
    if (typeof item.getAttachments !== "function") throw unavailableApi();
    return item;
  }

  private async inspect(attachment: NativeItem): Promise<PdfCandidate> {
    const candidate: PdfCandidate = {
      id: attachment.id,
      libraryID: attachment.libraryID,
      key: attachment.key,
      title: attachment.getDisplayTitle().trim() || "(Untitled attachment)",
      ...(typeof attachment.dateModified === "string"
        ? { dateModified: attachment.dateModified }
        : {}),
      availability: "missing",
      sizeBytes: null,
      ...(localFilename(attachment)
        ? { filename: localFilename(attachment) }
        : {}),
    };
    if (
      typeof attachment.getFilePathAsync !== "function" ||
      typeof this.files.stat !== "function"
    ) {
      throw unavailableApi();
    }
    if (typeof attachment.attachmentPath !== "string") {
      candidate.availability = "unsafe";
      candidate.diagnostic =
        "Attachment path is missing or has an unsupported representation.";
      return candidate;
    }
    // The installed getFilePathAsync() migrates old macOS persistent
    // descriptors by issuing an UPDATE on itemAttachments. Never invoke that
    // branch. Stored paths use storage: and modern linked paths are ordinary paths.
    if (attachment.attachmentPath.startsWith("AAAA")) {
      candidate.availability = "unsafe";
      candidate.diagnostic =
        "Legacy macOS attachment descriptor requires migration outside this diagnostic.";
      return candidate;
    }

    try {
      const path = await attachment.getFilePathAsync();
      if (!path) {
        candidate.diagnostic = "Attachment file is not locally available.";
        return candidate;
      }
      const info = await this.files.stat(path);
      if (
        info.type !== "regular" ||
        !Number.isSafeInteger(info.size) ||
        info.size < 0
      ) {
        candidate.availability = "unreadable";
        candidate.diagnostic = "Local path is not a readable regular file.";
        return candidate;
      }
      candidate.availability = "available";
      candidate.filename = path.split(/[/\\]/).pop();
      candidate.sizeBytes = info.size;
      if (
        typeof info.lastModified === "number" &&
        Number.isFinite(info.lastModified)
      )
        candidate.modifiedAt = info.lastModified;
    } catch (error) {
      const name =
        typeof error === "object" && error !== null && "name" in error
          ? error.name
          : "";
      candidate.availability =
        name === "NotFoundError" ? "missing" : "unreadable";
      candidate.diagnostic = "The local file could not be accessed.";
    }
    return candidate;
  }

  async discover(publication: Publication): Promise<PdfCandidate[]> {
    const item = await this.getPublication(publication);
    const ids = item.getAttachments!(false);
    if (
      !Array.isArray(ids) ||
      ids.some((id) => !Number.isSafeInteger(id) || id <= 0)
    ) {
      throw unavailableApi();
    }
    const candidates: PdfCandidate[] = [];
    for (const id of new Set(ids)) {
      const attachment = await this.getItem(id);
      if (!attachment || attachment.deleted) {
        throw new ExtractionError(
          "unavailable_pdf",
          "The attachment list changed during discovery. Try the publication again.",
        );
      }
      if (
        attachment.parentID !== publication.id ||
        attachment.libraryID !== publication.libraryID
      ) {
        throw new ExtractionError(
          "invalid_request",
          "Attachment membership could not be verified.",
        );
      }
      if (this.matchesFormat(attachment))
        candidates.push(await this.inspect(attachment));
    }
    return candidates;
  }

  /** Classification inventory: direct children only; one failed file cannot hide its siblings. */
  async discoverAttachments(
    publication: Publication,
  ): Promise<AttachmentCandidate[]> {
    const item = await this.getPublication(publication);
    const ids = item.getAttachments!(false);
    if (
      !Array.isArray(ids) ||
      ids.some((id) => !Number.isSafeInteger(id) || id <= 0)
    )
      throw unavailableApi();
    const result: AttachmentCandidate[] = [];
    for (const id of ids) {
      const unavailable: AttachmentCandidate = {
        id,
        libraryID: publication.libraryID,
        key: `unavailable-${id}`,
        title: "Inaccessible attachment",
        format: "unsupported",
        availability: "unreadable",
        sizeBytes: null,
      };
      try {
        const attachment = await this.getItem(id);
        if (!attachment || attachment.deleted) {
          result.push({
            ...unavailable,
            diagnostic: "Attachment missing or deleted during discovery.",
          });
          continue;
        }
        const identity = {
          id: attachment.id,
          libraryID: attachment.libraryID,
          key: attachment.key,
          title: attachment.getDisplayTitle().trim() || "(Untitled attachment)",
          ...(typeof attachment.dateModified === "string"
            ? { dateModified: attachment.dateModified }
            : {}),
          ...(localFilename(attachment)
            ? { filename: localFilename(attachment) }
            : {}),
        };
        if (
          attachment.parentID !== publication.id ||
          attachment.libraryID !== publication.libraryID
        ) {
          result.push({
            ...unavailable,
            ...identity,
            availability: "unsafe",
            diagnostic: "Direct attachment membership could not be verified.",
          });
          continue;
        }
        const format = attachment.isPDFAttachment?.()
          ? "pdf"
          : attachment.isEPUBAttachment?.()
            ? "epub"
            : "unsupported";
        if (format === "unsupported") {
          result.push({
            ...unavailable,
            ...identity,
            diagnostic:
              "Unsupported format or external-link attachment; not opened.",
          });
          continue;
        }
        result.push({ ...(await this.inspect(attachment)), format });
      } catch {
        result.push({
          ...unavailable,
          diagnostic:
            "Attachment metadata or local file could not be accessed.",
        });
      }
    }
    return result;
  }

  private matchesFormat(item: NativeItem): boolean {
    const check =
      this.format === "pdf" ? item.isPDFAttachment : item.isEPUBAttachment;
    if (typeof check !== "function") throw unavailableApi();
    return check.call(item);
  }

  async resolveLocal(
    publication: Publication,
    selected: PdfCandidate,
  ): Promise<string> {
    const parent = await this.getPublication(publication);
    const attachment = await this.getItem(selected.id);
    if (
      !attachment ||
      !identityMatches(attachment, selected) ||
      attachment.deleted ||
      attachment.parentID !== publication.id ||
      attachment.libraryID !== publication.libraryID ||
      !parent.getAttachments!(false).includes(selected.id)
    ) {
      throw new ExtractionError(
        "unavailable_pdf",
        "The chosen attachment is no longer attached to the publication.",
      );
    }
    if (!this.matchesFormat(attachment))
      throw new ExtractionError(
        "invalid_request",
        "The selected attachment format changed.",
      );
    const current = await this.inspect(attachment);
    if (current.availability !== "available") {
      throw new ExtractionError(
        "unavailable_pdf",
        current.diagnostic ?? "Attachment unavailable.",
      );
    }
    const path = await attachment.getFilePathAsync!();
    if (!path)
      throw new ExtractionError("unavailable_pdf", "Attachment unavailable.");
    return path;
  }
}

export class ZoteroPdfSource
  extends ZoteroAttachmentSource
  implements PdfSource
{
  constructor(host: PdfHost, files: LocalFiles) {
    super(host, files, "pdf");
  }

  async extract(
    publication: Publication,
    selected: PdfCandidate,
    maxPages: number | null,
  ): Promise<unknown> {
    if (!isPageLimit(maxPages))
      throw new ExtractionError("invalid_request", "Invalid PDF page limit.");
    if (typeof this.host.PDFWorker?.getFullText !== "function")
      throw unavailableApi();
    await this.resolveLocal(publication, selected);
    // Passing null explicitly requests all pages. Do not pass zero, which the
    // installed worker treats as unrestricted. Normal priority preserves the
    // native worker queue order. This method is independent of full-text indexing.
    return this.host.PDFWorker.getFullText(selected.id, maxPages, false);
  }
}
