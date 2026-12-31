// 제타 화면을 읽는 곳. 제타 화면이 바뀌면 이 파일만 고치면 된다. 읽기만 하고 바꾸지 않는다.
import { afterKey } from "./layout";
import type { Row } from "./layout";
import type { Line } from "./types";

const LOG = '[role="log"][aria-label="Chat messages"]';
const ROW = "[data-index][data-key]";
const STREAMING = '[data-streaming-reply="true"]';
export const GUIDE = "first-guide";

export interface ZetaRow extends Row { el: HTMLElement; pending: boolean }

export const findLog = () => document.querySelector<HTMLElement>(LOG);
export const isGenerating = () => document.querySelector(STREAMING) !== null;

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

// 이번 접속에서만 쓰이는 임시 이름(local-reply-3 등) → 새로고침해도 통하는 이름
const aliases = new Map<string, string>();
export const forgetAliases = () => aliases.clear();

export function readRows(log: HTMLElement): ZetaRow[] {
  const box = log.getBoundingClientRect();
  const scrolled = scroller(log).get();
  const rows = [...log.querySelectorAll<HTMLElement>(ROW)]
    .map((el) => {
      const r = el.getBoundingClientRect();
      return { el, index: Number(el.dataset.index), key: el.dataset.key ?? "", top: r.top - box.top + scrolled, height: r.height, pending: false };
    })
    .filter((r) => Number.isInteger(r.index))
    .sort((a, b) => a.index - b.index);

  const out: ZetaRow[] = [];
  for (const row of rows) {
    const raw = row.key;
    if (!raw.startsWith("message-") && raw !== GUIDE) {
      const before = out[out.length - 1];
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
