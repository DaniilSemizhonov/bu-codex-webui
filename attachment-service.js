import { mkdir, mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const MAX_BYTES = 25 * 1024 * 1024;

export class AttachmentUploadError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function saveAttachment(request, root = tmpdir()) {
  let filename;
  try { filename = decodeURIComponent(request.headers["x-file-name"] || ""); }
  catch { throw new AttachmentUploadError(400, "Invalid file name"); }
  if (!filename.trim() || filename === "." || filename === ".." || /[\\/\x00-\x1f\x7f]/.test(filename) || Buffer.byteLength(filename) > 255) {
    throw new AttachmentUploadError(400, "Invalid file name");
  }
  if (Number(request.headers["content-length"]) > MAX_BYTES) {
    throw new AttachmentUploadError(413, "Files must be 25 MB or smaller");
  }

  await mkdir(root, { recursive: true, mode: 0o700 });
  const directory = await mkdtemp(join(root, "codex-webui-upload-"));
  const path = join(directory, filename);
  try {
    const file = await open(path, "wx", 0o600);
    try {
      let size = 0;
      for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new AttachmentUploadError(413, "Files must be 25 MB or smaller");
        await file.writeFile(chunk);
      }
    } finally {
      await file.close();
    }
    return path;
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
