/**
 * Saving a file from another host in the browser, for the video downloader,
 * the explorer's video button and the browser extension's popup.
 *
 * A plain `<a download>` does not work across origins: the browser ignores
 * the attribute and opens the file instead. So the bytes are fetched, counted
 * as they arrive, and saved from an object URL under the name asked for.
 * That needs the host to allow the fetch (CORS); the reference PDS does, and
 * a host that does not throws `FileFetchBlocked`, for the page to offer the
 * address to open instead.
 */

/** The host did not answer the fetch, or would not let the page read it. */
export class FileFetchBlocked extends Error {}

/** Stop reading past this many bytes. Bluesky caps a video at 100 MB. */
export const DOWNLOAD_CAP = 200 * 1024 * 1024;

export async function fetchFile(
  url: string,
  options: {
    signal?: AbortSignal;
    /** The size the record declares, used when the response sends no length. */
    expected?: number | null;
    onProgress?: (received: number, total: number | null) => void;
  } = {},
): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch(url, { signal: options.signal });
  } catch (err) {
    if (options.signal?.aborted) throw err;
    throw new FileFetchBlocked('The host did not let the page read the file.');
  }
  if (!res.ok) throw new Error(`The host answered ${res.status}.`);
  const declared = Number(res.headers.get('content-length'));
  const total = declared > 0 ? declared : (options.expected ?? null);
  const type = res.headers.get('content-type') ?? '';
  if (!res.body) return res.blob();

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    if (received > DOWNLOAD_CAP) {
      await reader.cancel();
      throw new Error('The file is larger than this tool will save.');
    }
    options.onProgress?.(received, total);
  }
  return new Blob(chunks as BlobPart[], type ? { type } : undefined);
}

/** Hand a blob to the browser's download under `name`. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // After the click has been handled, so the download has its own handle on the data.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
