/** All game assets ship in `public/`; resolve them relative to the page so sub-folder hosting works. */
export const asset = (path: string) => new URL(path, document.baseURI).href;

/**
 * Which of these shipped files are not actually there. Dev servers answer a missing file with index.html
 * and status 200, so an HTML reply counts as missing too.
 */
export async function missingAssets(paths: string[]) {
  const found = await Promise.all(paths.map(async (p) => {
    try {
      const r = await fetch(asset(p), { method: "HEAD" });
      return r.ok && !r.headers.get("content-type")?.includes("text/html");
    } catch {
      return false;
    }
  }));
  return paths.filter((_, i) => !found[i]);
}
