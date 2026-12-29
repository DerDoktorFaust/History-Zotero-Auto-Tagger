import {
  VocabularyCatalog,
  MAX_VOCABULARY_BYTES,
  type VocabularyService,
} from "../vocabulary/catalog.ts";
export interface VocabularyFiles {
  exists(path: string): Promise<boolean>;
  readJSON(path: string): Promise<unknown>;
  writeJSON(
    path: string,
    value: unknown,
    options: { tmpPath: string },
  ): Promise<void>;
  readUTF8(path: string): Promise<string>;
  writeUTF8(path: string, value: string): Promise<void>;
  stat(path: string): Promise<{ size: number }>;
}
export async function vocabularyService(
  builtin: string,
  profile: string | undefined,
  files: VocabularyFiles,
  pick: (
    parent: Window | null,
    save: boolean,
    filename?: string,
  ) => Promise<string | undefined>,
): Promise<VocabularyService> {
  const path = profile
    ? profile + "/history-auto-tagger-vocabularies-v1.json"
    : undefined;
  const catalog = new VocabularyCatalog(
    builtin,
    path
      ? {
          read: async () =>
            (await files.exists(path)) ? files.readJSON(path) : undefined,
          write: (value) =>
            files.writeJSON(path, value, { tmpPath: path + ".tmp" }),
        }
      : undefined,
  );
  await catalog.initialize();
  return {
    catalog,
    async importFile(parent) {
      const source = await pick(parent, false);
      if (!source) return;
      if ((await files.stat(source)).size > MAX_VOCABULARY_BYTES)
        throw new Error("Vocabulary JSON exceeds the 8 MiB limit.");
      return catalog.import(await files.readUTF8(source));
    },
    async exportFile(id, parent) {
      const source = catalog.source(id);
      const destination = await pick(
        parent,
        true,
        "controlled-vocabulary.json",
      );
      if (destination) await files.writeUTF8(destination, source);
    },
  };
}
