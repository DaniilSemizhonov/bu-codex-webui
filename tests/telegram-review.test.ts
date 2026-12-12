import { expect, test } from "bun:test";
import { TelegramReviewService } from "../telegram-review-service.js";

test("returns the final answer for the configured WebUI turn, even if events arrive before the RPC reply", async () => {
  const service = new TelegramReviewService("secret", "editor", async (method, params) => {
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
  await expect(service.review("Test draft")).resolves.toBe("Edited draft");
});

test("prevents concurrent requests from steering the shared session", async () => {
  const browser = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const service = new TelegramReviewService("secret", "editor", (method, params) => {
    if (method === "thread/resume") return resume.promise;
    if (params.threadId === "other") return Promise.resolve("unrelated turn");
    return browser.promise;
  });

  const starting = service.requestFromBrowser("turn/start", { threadId: "editor" });
  await expect(service.review("Test draft")).rejects.toThrow("session_busy");
  browser.resolve(undefined);
  await starting;

  const review = service.review("Test draft");
  await expect(service.review("Duplicate")).rejects.toThrow("session_busy");
  await expect(service.requestFromBrowser("turn/steer", { threadId: "editor" })).rejects.toThrow("Telegram is reviewing");
  await expect(service.requestFromBrowser("turn/start", { threadId: "other" })).resolves.toBe("unrelated turn");
  resume.resolve({ thread: { status: { type: "active" } } });
  await expect(review).rejects.toThrow("session_busy");
});
