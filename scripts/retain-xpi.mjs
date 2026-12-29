import { readFile, writeFile } from "node:fs/promises";

/** Versioned artifacts are immutable. Reproducible identical builds are no-ops. */
export async function retainXpi(path, bytes) {
  try {
    await writeFile(path, bytes, { flag: "wx" });
    return true;
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const previous = await readFile(path);
    if (
      previous.length !== bytes.length ||
      previous.some((value, index) => value !== bytes[index])
    )
      throw new Error(
        "This versioned XPI already exists with different contents. Increment the plugin version; the retained XPI was not overwritten.",
      );
    return false;
  }
}
