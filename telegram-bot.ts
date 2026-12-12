import { TELEGRAM_REVIEW_PATH, TELEGRAM_REVIEW_TIMEOUT_MS } from "./telegram-review-service.js";

const token = process.env.TELEGRAM_BOT_TOKEN || "";
const chatId = Number(process.env.TELEGRAM_CHAT_ID);
const userId = Number(process.env.TELEGRAM_USER_ID);
const bridgeToken = process.env.CODEX_WEBUI_TELEGRAM_BRIDGE_TOKEN || "";
const bridgeUrl = process.env.CODEX_WEBUI_TELEGRAM_BRIDGE_URL || "http://codex-webui:8900";
if (!/^\d+:[\w-]+$/.test(token) || !Number.isSafeInteger(chatId) || chatId >= 0 ||
    !Number.isSafeInteger(userId) || userId <= 0 || bridgeToken.length < 32) {
  throw new Error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, TELEGRAM_USER_ID and CODEX_WEBUI_TELEGRAM_BRIDGE_TOKEN");
}

type TelegramMessage = {
  date: number;
  chat: { id: number };
  from?: { id: number };
  sender_chat?: unknown;
  text?: string;
  ephemeral_message_id?: number;
  reply_to_message?: { text?: string; caption?: string };
};
type Update = { update_id: number; message?: TelegramMessage };

const shutdown = new AbortController();
process.on("SIGTERM", () => shutdown.abort());
process.on("SIGINT", () => shutdown.abort());

async function telegram<T>(method: string, body: object, timeout = 8000): Promise<T> {
  const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(timeout)]),
  });
  const result = await response.json() as { ok: boolean; result: T };
  if (!response.ok || !result.ok) throw new Error(`${method} failed (${response.status})`);
  return result.result;
}

const statusMessages: Record<number, string> = {
  409: "Сессия WebUI занята. Попробуй ещё раз после завершения текущего ответа.",
  503: "Сессия WebUI сейчас недоступна. Проверь, что сессия существует и Codex подключён.",
  504: "Codex не успел закончить проверку. Проверь сессию в WebUI.",
};

async function reviewDraft(draft: string) {
  try {
    const response = await fetch(new URL(TELEGRAM_REVIEW_PATH, bridgeUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${bridgeToken}`, "content-type": "application/json" },
      body: JSON.stringify({ draft }),
      redirect: "error",
      signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(TELEGRAM_REVIEW_TIMEOUT_MS + 65_000)]),
    });
    if (response.ok) {
      const { text } = await response.json() as { text?: string };
      if (text) {
        if (text.length <= 4096) return text;
        const suffix = "\n\n…Полный ответ — в сессии WebUI.";
        return text.slice(0, 4096 - suffix.length).replace(/[\uD800-\uDBFF]$/, "") + suffix;
      }
    }
    if (statusMessages[response.status]) return statusMessages[response.status];
    console.error(`[telegram-bot] WebUI review failed (${response.status})`);
  } catch {
    if (!shutdown.signal.aborted) console.error("[telegram-bot] Unable to reach the WebUI review service");
  }
  return "Не удалось получить правки. Проверь сессию и настройки интеграции в WebUI.";
}

async function handle(message: TelegramMessage, username: string) {
  if (message.chat.id !== chatId || message.from?.id !== userId || message.sender_chat ||
      message.ephemeral_message_id == null || Date.now() / 1000 - message.date >= 14) return;
  const match = /^\/review(?:@(\w+))?(?:\s+([\s\S]*))?$/i.exec(message.text || "");
  if (!match || (match[1] && match[1].toLowerCase() !== username.toLowerCase())) return;

  const draft = (message.reply_to_message?.text ?? message.reply_to_message?.caption ?? match[2] ?? "").trim();
  const text = draft ? "Проверяю пост…" : "Ответь командой /review на текст поста или вставь черновик после команды.";
  const placeholder = await telegram<TelegramMessage>("sendMessage", {
    chat_id: chatId,
    text,
    reply_parameters: { ephemeral_message_id: message.ephemeral_message_id },
    ephemeral_message_parameters: { receiver_user_id: userId },
  }, 5000);
  if (!draft || placeholder.ephemeral_message_id == null) return;
  const review = await reviewDraft(draft);
  if (shutdown.signal.aborted) return;
  await telegram("editEphemeralMessageText", {
    chat_id: chatId,
    receiver_user_id: userId,
    ephemeral_message_id: placeholder.ephemeral_message_id,
    text: review,
    link_preview_options: { is_disabled: true },
  });
}

async function run() {
  const { username } = await telegram<{ username: string }>("getMe", {});
  await telegram("setMyCommands", {
    scope: { type: "chat_member", chat_id: chatId, user_id: userId },
    commands: [{ command: "review", description: "Предложить правки к посту", is_ephemeral: true }],
  });
  console.log(`[telegram-bot] @${username} is ready`);

  let offset = 0;
  while (!shutdown.signal.aborted) {
    try {
      const updates = await telegram<Update[]>("getUpdates", {
        offset,
        timeout: 25,
        allowed_updates: ["message"],
      }, 35_000);
      for (const { update_id, message } of updates) {
        offset = update_id + 1;
        if (message) void handle(message, username).catch(() => {
          if (!shutdown.signal.aborted) console.error("[telegram-bot] Could not deliver an ephemeral reply");
        });
      }
    } catch {
      if (shutdown.signal.aborted) break;
      console.error("[telegram-bot] Telegram polling failed; retrying");
      await Bun.sleep(3000);
    }
  }
}

try {
  await run();
} catch {
  if (!shutdown.signal.aborted) {
    console.error("[telegram-bot] Could not register /review. Check the bot token, group membership and Telegram IDs.");
    process.exitCode = 1;
  }
}
