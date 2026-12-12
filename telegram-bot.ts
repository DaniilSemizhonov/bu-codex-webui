import { TELEGRAM_REVIEW_PATH, TELEGRAM_REVIEW_TIMEOUT_MS } from "./telegram-review-service.js";
import { isGroupId, isReviewCommand, TELEGRAM_ROUTES_PATH, type TelegramRoute } from "./telegram-review-routes.js";

const token = process.env.TELEGRAM_BOT_TOKEN || "";
const adminId = Number(process.env.TELEGRAM_ADMIN_ID || 0);
const bridgeToken = process.env.CODEX_WEBUI_TELEGRAM_BRIDGE_TOKEN || "";
const bridgeUrl = process.env.CODEX_WEBUI_TELEGRAM_BRIDGE_URL || "http://codex-webui:8900";
if (!/^\d+:[\w-]+$/.test(token) || bridgeToken.length < 32 || !Number.isSafeInteger(adminId) || adminId < 0) {
  throw new Error("Check TELEGRAM_BOT_TOKEN, CODEX_WEBUI_TELEGRAM_BRIDGE_TOKEN and TELEGRAM_ADMIN_ID");
}

type TelegramMessage = {
  date: number;
  chat: { id: number; type: string };
  from?: { id: number; is_bot: boolean };
  sender_chat?: unknown;
  text?: string;
  message_thread_id?: number;
  ephemeral_message_id?: number;
  reply_to_message?: { text?: string; caption?: string };
};
type Update = { update_id: number; message?: TelegramMessage };
type MenuRoute = Pick<TelegramRoute, "chatId" | "command"> & Partial<Pick<TelegramRoute, "cwd">>;
let routes: MenuRoute[] = [];
let adminQueue = Promise.resolve();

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
  404: "Эта команда больше не настроена для группы.",
  409: "Сессия WebUI занята. Попробуй ещё раз после завершения текущего ответа.",
  503: "Сессия WebUI сейчас недоступна. Проверь, что сессия существует и Codex подключён.",
  504: "Codex не успел закончить проверку. Проверь сессию в WebUI.",
};

function bridge(path: string, method: string, payload?: object, timeout = 10_000) {
  return fetch(new URL(path, bridgeUrl), {
    method,
    headers: { authorization: `Bearer ${bridgeToken}`, "content-type": "application/json" },
    body: payload && JSON.stringify(payload),
    redirect: "error",
    signal: AbortSignal.any([shutdown.signal, AbortSignal.timeout(timeout)]),
  });
}

async function reviewDraft(chatId: number, command: string, draft: string) {
  try {
    const response = await bridge(TELEGRAM_REVIEW_PATH, "POST", { chatId, command, draft }, TELEGRAM_REVIEW_TIMEOUT_MS + 65_000);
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

async function syncMenu(chatId: number) {
  const scope = { type: "chat", chat_id: chatId };
  const commands = routes.filter(route => route.chatId === chatId)
    .map(({ command }) => ({ command, description: "Предложить правки к посту", is_ephemeral: true }));
  if (commands.length) await telegram("setMyCommands", { scope, commands });
  else await telegram("deleteMyCommands", { scope });
}

async function sendAdmin(text: string) {
  for (const part of text.match(/.{1,1900}/gsu) || []) {
    await telegram("sendMessage", { chat_id: adminId, text: part, link_preview_options: { is_disabled: true } });
  }
}

const adminHelp = [
  "Команды редактора:",
  "/addreview news -1001234567890 /home/codex/projects/news — добавить /review_news или сменить её папку",
  "/delreview news -1001234567890 — убрать команду из группы",
  "/reviews — показать привязки",
  "Чтобы узнать ID группы, добавь в неё бота и отправь там /chatid@имя_бота. Ответ придёт сюда.",
].join("\n");

async function handleAdmin(command: string, args: string) {
  if (["start", "help"].includes(command)) return sendAdmin(adminHelp);
  if (command === "reviews") {
    const list = routes.map(route => `/${route.command} · ${route.chatId} · ${route.cwd || "сессия из .env"}`);
    return sendAdmin(list.join("\n") || "Привязок пока нет. Используй /addreview.");
  }
  if (command !== "addreview" && command !== "delreview") return;
  const adding = command === "addreview";
  const match = /^\/?(?:review_)?([a-z0-9_]{1,25})\s+(-\d+)(?:\s+(.+))?$/.exec(args);
  const reviewCommand = match ? `review_${match[1]}` : "";
  const chatId = Number(match?.[2]);
  const cwd = match?.[3] ?? "";
  if (!isReviewCommand(reviewCommand) || !isGroupId(chatId) || adding !== Boolean(cwd)) {
    return sendAdmin(adding
      ? "Использование: /addreview news -1001234567890 /home/codex/projects/news"
      : "Использование: /delreview news -1001234567890");
  }

  const response = await bridge(TELEGRAM_ROUTES_PATH, adding ? "POST" : "DELETE", { chatId, command: reviewCommand, cwd });
  const result = await response.json() as { routes?: MenuRoute[]; error?: string };
  if (!response.ok || !result.routes) {
    const reason = result.error === "project_unavailable"
      ? "Папка должна существовать внутри разрешённого каталога проектов WebUI. Укажи абсолютный путь внутри контейнера."
      : result.error === "session_busy"
        ? "Дождись завершения проверки и повтори команду."
        : "Не удалось изменить привязку. Проверь настройки и логи WebUI.";
    return sendAdmin(reason);
  }
  routes = result.routes;
  try { await syncMenu(chatId); }
  catch {
    return sendAdmin("Настройка сохранена, но меню группы не обновилось. Проверь, что бот добавлен в группу, и повтори команду.");
  }
  await sendAdmin(adding ? `/${reviewCommand} доступна в группе ${chatId}.\nПапка: ${cwd}` : `/${reviewCommand} убрана из группы ${chatId}.`);
}

async function handle(message: TelegramMessage, username: string) {
  const sender = message.from;
  if (!sender || sender.is_bot || message.sender_chat) return;
  const match = /^\/([a-z0-9_]+)(?:@(\w+))?(?:\s+([\s\S]*))?$/i.exec(message.text || "");
  if (!match || (match[2] && match[2].toLowerCase() !== username.toLowerCase())) return;
  const command = match[1].toLowerCase();
  const args = match[3]?.trim() ?? "";
  const chatId = message.chat.id;
  const age = Date.now() / 1000 - message.date;
  if (sender.id === adminId && age < 300) {
    if (message.chat.type === "private" && chatId === adminId) {
      adminQueue = adminQueue.then(() => handleAdmin(command, args)).catch(async () => {
        if (!shutdown.signal.aborted) await sendAdmin("Не удалось выполнить команду. Проверь логи бота и WebUI.").catch(() => {});
      });
      return;
    }
    if (isGroupId(chatId) && command === "chatid") return sendAdmin(`ID группы: ${chatId}`);
  }
  if (message.ephemeral_message_id == null || age >= 14 ||
      !routes.some(route => route.chatId === chatId && route.command === command)) return;

  const draft = (message.reply_to_message?.text ?? message.reply_to_message?.caption ?? args).trim();
  const text = draft ? "Проверяю пост…" : `Ответь командой /${command} на текст поста или вставь черновик после команды.`;
  const placeholder = await telegram<TelegramMessage>("sendMessage", {
    chat_id: chatId,
    message_thread_id: message.message_thread_id,
    text,
    reply_parameters: { ephemeral_message_id: message.ephemeral_message_id },
    ephemeral_message_parameters: { receiver_user_id: sender.id },
  }, 5000);
  if (!draft || placeholder.ephemeral_message_id == null) return;
  const review = await reviewDraft(chatId, command, draft);
  if (shutdown.signal.aborted) return;
  await telegram("editEphemeralMessageText", {
    chat_id: chatId,
    receiver_user_id: sender.id,
    ephemeral_message_id: placeholder.ephemeral_message_id,
    text: review,
    link_preview_options: { is_disabled: true },
  });
}

async function run() {
  const { username } = await telegram<{ username: string }>("getMe", {});
  const response = await bridge(TELEGRAM_ROUTES_PATH, "GET");
  if (!response.ok) throw new Error(`Could not load routes (${response.status})`);
  ({ routes } = await response.json() as { routes: MenuRoute[] });
  await Promise.all([...new Set(routes.map(route => route.chatId))].map(async chatId => {
    try { await syncMenu(chatId); }
    catch { console.error(`[telegram-bot] Could not update commands in group ${chatId}`); }
  }));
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
    console.error("[telegram-bot] Could not start. Check the bot token and WebUI bridge settings.");
    process.exitCode = 1;
  }
}
