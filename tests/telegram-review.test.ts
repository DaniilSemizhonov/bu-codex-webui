import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TelegramReviewService } from "../telegram-review-service.js";
import { TelegramReviewRoutes } from "../telegram-review-routes.js";

test("returns the final answer for the configured WebUI turn, even if events arrive before the RPC reply", async () => {
  const service = new TelegramReviewService("secret", async (method, params) => {
    expect(params.threadId).toBe("editor");
    if (method === "thread/resume") return { thread: { status: { type: "idle" }, cwd: "/projects/editorial" } };
    expect(method).toBe("turn/start");
    expect(params.cwd).toBe("/projects/editorial");
    expect(params.input[0].text).toContain("AGENTS.md");
    expect(params.input[0].text).toEndWith("Test draft");
    expect(params.sandboxPolicy).toEqual({ type: "readOnly", networkAccess: false });
    service.onNotification("turn/started", { threadId: "editor", turn: { id: "review" } });
    service.onNotification("item/completed", {
      threadId: "editor", turnId: "review", item: { type: "agentMessage", text: "Edited draft" },
    });
    service.onNotification("item/completed", {
      threadId: "other", turnId: "review", item: { type: "agentMessage", text: "Wrong thread" },
    });
    service.onNotification("item/completed", {
      threadId: "editor", turnId: "review", item: { type: "agentMessage", phase: "commentary", text: "Progress" },
    });
    service.onNotification("turn/completed", { threadId: "editor", turn: { id: "review", status: "completed", items: [] } });
    return { turn: { id: "review" } };
  });

  expect(service.authorize(undefined)).toBe(false);
  expect(service.authorize("Bearer browser-token")).toBe(false);
  expect(service.authorize("Bearer secret")).toBe(true);
  await expect(service.review("Test draft", { threadId: "editor" })).resolves.toBe("Edited draft");
});

test("prevents concurrent requests from steering the shared session", async () => {
  const browser = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const service = new TelegramReviewService("secret", (method, params) => {
    if (method === "thread/resume") return resume.promise;
    if (params.threadId === "other") return Promise.resolve("unrelated turn");
    return browser.promise;
  });

  const starting = service.requestFromBrowser("turn/start", { threadId: "editor" });
  const target = { threadId: "editor" };
  await expect(service.review("Test draft", target)).rejects.toThrow("session_busy");
  browser.resolve(undefined);
  await starting;

  const review = service.review("Test draft", target);
  await expect(service.review("Duplicate", target)).rejects.toThrow("session_busy");
  await expect(service.requestFromBrowser("turn/steer", { threadId: "editor" })).rejects.toThrow("Telegram is reviewing");
  await expect(service.requestFromBrowser("turn/start", { threadId: "other" })).resolves.toBe("unrelated turn");
  resume.resolve({ thread: { status: { type: "active" } } });
  await expect(review).rejects.toThrow("session_busy");
});

test("creates independent project sessions and routes concurrent Codex answers by thread", async () => {
  const started = new Map<string, string>();
  const service = new TelegramReviewService("secret", async (method, params) => {
    if (method === "thread/start") return { thread: { id: params.cwd } };
    if (method === "thread/name/set") return {};
    expect(method).toBe("turn/start");
    expect(params.cwd).toBe(params.threadId);
    service.onNotification("turn/started", { threadId: params.threadId, turn: { id: "turn" } });
    service.onNotification("turn/completed", {
      threadId: params.threadId, turn: {
        id: "turn", status: "completed", items: [{ type: "agentMessage", text: params.cwd }],
      },
    });
    return { turn: { id: "turn" } };
  });

  const projects = ["/projects/news", "/projects/social"];
  expect(await Promise.all(projects.map(cwd => service.review("Draft", {
    cwd, name: cwd, assignThread: id => started.set(cwd, id),
  })))).toEqual(projects);
  expect([...started.values()]).toEqual(projects);
});

test("persists command bindings by group and preserves the thread only for the same project", () => {
  const dir = mkdtempSync(join(tmpdir(), "telegram-routes-"));
  try {
    const root = join(dir, "projects");
    const file = join(dir, "state", "routes.json");
    mkdirSync(join(root, "news"), { recursive: true });
    mkdirSync(join(root, "social"));
    symlinkSync(dir, join(root, "outside"));
    let store = new TelegramReviewRoutes(file, root);
    const news = store.projectPath(join(root, "news"));
    const social = store.projectPath(join(root, "social"));
    expect(news).toBe(realpathSync(join(root, "news")));
    expect(() => store.projectPath(join(root, "outside"))).toThrow("outside allowed roots");
    expect(() => store.projectPath("news")).toThrow("project_unavailable");

    store.set(-100, "review_posts", news);
    store.set(-200, "review_posts", social);
    store.assignThread(store.find(-100, "review_posts")!, "news-thread");
    store = new TelegramReviewRoutes(file, root);
    store.set(-100, "review_posts", news);
    expect(store.find(-100, "review_posts")?.threadId).toBe("news-thread");
    store.set(-100, "review_posts", social);
    expect(store.find(-100, "review_posts")?.threadId).toBeUndefined();
    store.delete(-100, "review_posts");
    expect(new TelegramReviewRoutes(file, root).list()).toEqual([
      { chatId: -200, command: "review_posts", cwd: social },
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
