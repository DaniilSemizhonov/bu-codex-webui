import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectFolder, listFolders, resolveBrowsePath } from "../folder-service.js";

describe("folder browser", () => {
  test("lists only visible directories in stable order", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-webui-folders-"));
    mkdirSync(join(root, "zeta"));
    mkdirSync(join(root, "Alpha"));
    mkdirSync(join(root, ".secret"));
    writeFileSync(join(root, "file.txt"), "x");
    expect(listFolders(root).folders.map((item) => item.name)).toEqual(["Alpha", "zeta"]);
  });

  test("allows browsing only under configured roots", () => {
    const home = join(tmpdir(), "codex-webui-home");
    expect(resolveBrowsePath("~/projects", [home], home)).toBe(join(home, "projects"));
    expect(() => resolveBrowsePath("/etc", [home], home)).toThrow("outside allowed roots");
  });

  test("returns parent only when parent is still allowed", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-webui-parent-"));
    const child = join(root, "child"); mkdirSync(child);
    expect(listFolders(child, [root]).parent).toBe(root);
    expect(listFolders(root, [root]).parent).toBeNull();
  });

  test("rejects a symbolic link that escapes an allowed root", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-webui-symlink-root-"));
    const outside = mkdtempSync(join(tmpdir(), "codex-webui-symlink-outside-"));
    const link = join(root, "outside");
    symlinkSync(outside, link);
    expect(() => resolveBrowsePath(link, [root], root)).toThrow("outside allowed roots");
    expect(() => listFolders(link, [root])).toThrow("outside allowed roots");
  });

  test("creates a visible project directory and rejects duplicate names and escaping paths", () => {
    const root = mkdtempSync(join(tmpdir(), "codex-webui-create-folder-"));
    const outside = mkdtempSync(join(tmpdir(), "codex-webui-create-outside-"));
    try {
      const parent = join(root, "projects");
      mkdirSync(parent);
      const name = "Мой проект";
      expect(createProjectFolder("~/projects", name, [root], root).path).toBe(join(parent, name));
      expect(listFolders(parent, [root]).folders.map(folder => folder.name)).toEqual([name]);
      expect(() => createProjectFolder(parent, name, [root])).toThrow("EEXIST");
      for (const invalid of ["", "..", "../other", "a/b", "a\\b", ".hidden"]) {
        expect(() => createProjectFolder(parent, invalid, [root])).toThrow("Enter a valid folder name");
      }
      expect(() => createProjectFolder(outside, "escape", [root])).toThrow("outside allowed roots");
      const link = join(root, "link");
      symlinkSync(outside, link);
      expect(() => createProjectFolder(link, "escape", [root])).toThrow("outside allowed roots");
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});
