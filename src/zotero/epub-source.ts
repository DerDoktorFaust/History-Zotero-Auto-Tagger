import {
  ProtectedEpubError,
  type EpubOpen,
  type EpubParser,
} from "../document/epub.ts";

interface ZipReader {
  open(file: unknown): void;
  hasEntry(name: string): boolean;
  close(): void;
}
interface EpubNativeHost {
  File: { pathToFile(path: string): unknown };
}
interface NativeComponents {
  classes: Record<string, { createInstance(iface: unknown): unknown }>;
  interfaces: { nsIZipReader: unknown };
}
interface ChromeModules {
  importESModule(uri: string): unknown;
}

export function nativeEpubOpen(
  host: EpubNativeHost,
  components: NativeComponents,
  chrome: ChromeModules,
): EpubOpen {
  return (path) => {
    const factory = components.classes["@mozilla.org/libjar/zip-reader;1"];
    if (!factory) throw new Error("Native archive reader unavailable.");
    const archive = factory.createInstance(
      components.interfaces.nsIZipReader,
    ) as ZipReader;
    archive.open(host.File.pathToFile(path));
    try {
      // Conservative protection check. Encrypted/font-obfuscated EPUBs are
      // left unopened, including encrypted-content formats not supported here.
      if (
        archive.hasEntry("META-INF/encryption.xml") ||
        archive.hasEntry("META-INF/rights.xml")
      )
        throw new ProtectedEpubError("Protected EPUB is unavailable.");
    } finally {
      archive.close();
    }
    const { EPUB } = chrome.importESModule(
      "chrome://zotero/content/EPUB.mjs",
    ) as { EPUB: new (path: string) => EpubParser };
    if (typeof EPUB !== "function")
      throw new Error("Native EPUB API unavailable.");
    return new EPUB(path);
  };
}
