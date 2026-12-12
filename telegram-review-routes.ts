import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { isDirectory, resolveBrowsePath } from "./folder-service.js";

export const TELEGRAM_ROUTES_PATH = "/routes";
export const isReviewCommand = (value: unknown): value is string =>
  typeof value === "string" && /^review_[a-z0-9_]{1,25}$/.test(value);
export const isGroupId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value < 0;

export type TelegramRoute = { chatId: number; command: string; cwd: string; threadId?: string };

export class TelegramReviewRoutes {
  private routes: TelegramRoute[];

  constructor(private readonly path: string, private readonly projectRoot: string) {
    let raw: string;
    try { raw = readFileSync(path, "utf8"); }
    catch (error: any) {
      if (error?.code !== "ENOENT") throw error;
      this.routes = [];
      return;
    }
    const routes = JSON.parse(raw);
    if (!Array.isArray(routes) || routes.some(route => !isGroupId(route?.chatId) ||
        !isReviewCommand(route.command) || typeof route.cwd !== "string" || !isAbsolute(route.cwd) ||
        (route.threadId !== undefined && typeof route.threadId !== "string"))) {
      throw new Error("Invalid Telegram review routes file");
    }
    this.routes = routes;
  }

  list() {
    return this.routes;
  }

  find(chatId: number, command: string) {
    return this.routes.find(route => route.chatId === chatId && route.command === command);
  }

  projectPath(cwd: string) {
    if (!isAbsolute(cwd)) throw new Error("project_unavailable");
    const path = resolveBrowsePath(cwd, [this.projectRoot, realpathSync(this.projectRoot)]);
    if (!isDirectory(path)) throw new Error("project_unavailable");
    return realpathSync(path);
  }

  set(chatId: number, command: string, cwd: string) {
    const current = this.find(chatId, command);
    if (current?.cwd === cwd) return;
    this.save([...this.routes.filter(route => route !== current), { chatId, command, cwd }]);
  }

  delete(chatId: number, command: string) {
    const current = this.find(chatId, command);
    if (current) this.save(this.routes.filter(route => route !== current));
  }

  assignThread(route: TelegramRoute, threadId: string) {
    if (!this.routes.includes(route)) return;
    this.save(this.routes.map(value => value === route ? { ...route, threadId } : value));
  }

  private save(routes: TelegramRoute[]) {
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = `${this.path}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(routes) + "\n", { flag: "wx", mode: 0o600 });
      renameSync(temp, this.path);
      this.routes = routes;
    } finally {
      rmSync(temp, { force: true });
    }
  }
}
