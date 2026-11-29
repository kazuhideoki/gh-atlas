export class JsonBodyError extends Error {
  constructor(status) {
    super(status === 413 ? "入力が長すぎます。" : "入力を確認してください。");
    this.status = status;
  }
}

export async function readJsonBody(
  request,
  maxBytes,
  { requireJson = false, empty } = {},
) {
  const mediaType = request.headers
    .get("content-type")
    ?.split(";", 1)[0]
    .trim()
    .toLowerCase();
  if (requireJson && mediaType !== "application/json")
    throw new JsonBodyError(400);
  const reader = request.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxBytes) throw new JsonBodyError(413);
        text += decoder.decode(value, { stream: true });
      }
      text += decoder.decode();
    }
    if (!bytes && empty !== undefined) return empty;
    return JSON.parse(text);
  } catch (error) {
    if (reader) void reader.cancel().catch(() => {});
    if (error instanceof JsonBodyError) throw error;
    throw new JsonBodyError(400);
  } finally {
    reader?.releaseLock();
  }
}
