// 제타 화면을 읽는 곳. 제타 화면이 바뀌면 이 파일만 고치면 된다. 읽기만 하고 바꾸지 않는다.
import { afterKey } from "./layout";
import type { Row } from "./layout";
import type { Line } from "./types";

const LOG = '[role="log"][aria-label="Chat messages"]';
const ROW = "[data-index]";
const MESSAGE = /^(message-|pending-user|local-reply)/;
const STREAMING = '[data-streaming-reply="true"]';
export const GUIDE = "first-guide";

/** message: 대화인지, 아니면 안내나 구분선처럼 목록에 섞인 다른 줄인지 */
export interface ZetaRow extends Row { el: HTMLElement; raw: string; pending: boolean; message: boolean }

export const findLog = () => document.querySelector<HTMLElement>(LOG);
/** 지금 쓰이고 있는 답변의 글. 생성 중이 아니면 null */
export const streamingText = () => document.querySelector<HTMLElement>(STREAMING)?.textContent ?? null;

/** 채팅방 위쪽 제목줄에 적힌 채팅 제목. 제목줄은 대화창 안에 있을 때도, 바깥 페이지에 있을 때도 있다 */
export function chatName(): string {
  for (const el of document.querySelectorAll<HTMLElement>('[data-testid="chat-header-profile"]')) {
    const text = (el.innerText || el.textContent || "").split("\n").map((s) => s.trim()).find(Boolean);
    if (text) return text;
  }
  return "";
}

/** 대화 위를 덮는 제목줄의 아래쪽 끝(화면 기준 px). 없으면 0 */
export function headerBottom(): number {
  const parts = document.querySelectorAll('[data-testid="chat-header-profile"], [data-testid="chat-header-model"], [aria-label="Open chat menu"]');
  return Math.max(0, ...[...parts].map((el) => el.getBoundingClientRect().bottom));
}

/** 대화 목록은 거꾸로 쌓여서 맨 아래가 0, 위로 갈수록 음수다. 보통 방식으로 바뀌어도 동작하게 둘 다 처리한다. */
export function scroller(log: HTMLElement) {
  const reversed = getComputedStyle(log).flexDirection === "column-reverse";
  const max = () => Math.max(0, log.scrollHeight - log.clientHeight);
  return {
    max,
    get: () => (reversed ? max() + log.scrollTop : log.scrollTop),
    set: (fromTop: number) => { log.scrollTo({ top: reversed ? fromTop - max() : fromTop, behavior: "instant" }); },
  };
}

export const OTHER = "other:";
// 이번 접속에서만 쓰이는 임시 이름(local-reply-3 등) → 새로고침해도 통하는 이름
const aliases = new Map<string, string>();
export const forgetAliases = () => aliases.clear();

export function readRows(log: HTMLElement): ZetaRow[] {
  const box = log.getBoundingClientRect();
  const scrolled = scroller(log).get();
  const rows = [...log.querySelectorAll<HTMLElement>(ROW)]
    .filter((el) => !el.parentElement?.closest(ROW)) // 메시지 안쪽에 같은 표시가 있어도 바깥 줄만 센다
    .map((el) => {
      const r = el.getBoundingClientRect();
      const raw = el.dataset.key ?? "";
      return { el, raw, index: Number(el.dataset.index), key: raw, top: r.top - box.top + scrolled, height: r.height, pending: false, message: true };
    })
    .filter((r) => Number.isInteger(r.index))
    .sort((a, b) => a.index - b.index);

  const out: ZetaRow[] = [];
  for (const row of rows) {
    const raw = row.key;
    const before = out[out.length - 1];
    if (raw !== GUIDE && !MESSAGE.test(raw)) {
      // 메시지가 아닌 줄. 대화로 세지 않지만 번호를 차지하므로, 앞줄에 붙은 이름을 지어 순서만 기억한다
      if (!before || before.index !== row.index - 1) continue;
      row.key = OTHER + before.key;
      row.message = false;
    } else if (!raw.startsWith("message-") && raw !== GUIDE) {
      row.pending = raw.startsWith("pending");
      const adjacent = before && before.index === row.index - 1;
      const name = adjacent ? afterKey(before.key) : aliases.get(raw);
      if (!name) continue; // 무엇의 다음인지 아직 알 수 없다
      if (!row.pending) aliases.set(raw, name);
      row.key = name;
    }
    out.push(row);
  }
  return out;
}

/** 메시지 하나를 "이름: 글" 형태로 읽는다. 다시 생성한 답이 여러 개면 지금 보이는 것만 읽는다. */
export function readLine(row: ZetaRow): Line {
  const scope = row.el.querySelector<HTMLElement>(".swiper-slide-active") ?? row.el;
  const mine = scope.querySelector(".ml-auto .chat, .bg-bubble-user") !== null;
  const text = [...scope.querySelectorAll<HTMLElement>(".chat")]
    .map((chat) => {
      const words = (chat.innerText || "").replace(/\s+/g, " ").trim();
      const name = mine ? "" : speakerOf(chat, scope);
      return words && name ? `${name}: ${words}` : words;
    })
    .filter(Boolean)
    .join("\n");
  return { key: row.key, role: mine ? "me" : "bot", text };
}

function speakerOf(chat: HTMLElement, scope: HTMLElement): string {
  for (let el = chat.parentElement; el; el = el.parentElement) {
    if (el.querySelectorAll(".chat").length > 1) return "";
    const name = el.querySelector("span.caption1")?.textContent?.trim();
    if (name) return name;
    if (el === scope) return "";
  }
  return "";
}
