// 옆 패널: 목차 모아보기, 고치기, 직접 추가하기, 자동 목차 켜고 끄기.
import { CHECK_EVERY, MIN_GAP, SCAN_MAX } from "./turns";
import { API_KEY, roomOf, tocKey } from "./types";
import type { FrameRequest, Heading, Request, Toc, View } from "./types";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const main = $("main"), list = $("list"), notice = $("notice"), status = $("status");
const auto = $<HTMLInputElement>("auto");

let room: string | null = null;
let tabId: number | undefined;
let toc: Toc = { headings: [] };
let view: View | null = null;
let editing: string | null = null;
let hasKey = false;
let pageName = ""; // 바깥 제타 페이지에서 읽은 채팅 제목

const save = (message: Request) => chrome.runtime.sendMessage(message);
const ask = async (message: FrameRequest) => {
  try { return await chrome.tabs.sendMessage(tabId!, message); } catch { return undefined; }
};
const NOT_READY = "대화창과 연결되지 않았어요. 제타 페이지를 새로고침해 주세요.";

function button(text: string, label: string, onclick: () => void, className = "tool") {
  const b = document.createElement("button");
  Object.assign(b, { type: "button", textContent: text, className, title: label, onclick });
  b.setAttribute("aria-label", label);
  return b;
}

function ordered() {
  const at = new Map(view?.room === room ? view!.items.map((i) => [i.id, i]) : []);
  return toc.headings
    .map((h) => ({ h, v: at.get(h.id) }))
    .sort((a, b) => (a.v?.index ?? -1e9) - (b.v?.index ?? -1e9) || a.h.createdAt - b.h.createdAt);
}

function item(h: Heading, state: string | undefined) {
  const li = document.createElement("li");
  li.dataset.id = h.id;
  li.classList.toggle("sub", h.level === 2);
  li.classList.toggle("now", view?.currentId === h.id);
  li.classList.toggle("away", state !== "loaded");
  if (editing === h.id) {
    const form = document.createElement("form");
    form.style.flex = "1";
    const input = document.createElement("input");
    input.maxLength = 30;
    input.value = h.title;
    input.required = true;
    input.setAttribute("aria-label", "목차 제목");
    input.onkeydown = (e) => { if (e.key === "Escape") { editing = null; draw(); } };
    const ok = document.createElement("button");
    ok.textContent = "저장";
    form.append(input, ok);
    form.onsubmit = (e) => {
      e.preventDefault();
      const title = input.value.trim();
      editing = null;
      if (title && title !== h.title) void save({ type: "PUT_HEADING", room: room!, heading: { ...h, title } });
      draw();
    };
    li.append(form);
    queueMicrotask(() => { input.focus(); input.select(); });
    return li;
  }
  const go = button(h.title, `${h.title} 대화로 이동`, async () => {
    notice.textContent = "";
    const r = await ask({ type: "FRAME_JUMP", id: h.id });
    if (!r) notice.textContent = NOT_READY;
    else if (r.error) notice.textContent = r.error;
  }, "go");
  if (state === "unloaded") go.title += " (아직 불러오지 않은 대화라 조금 걸려요)";
  if (state === "missing") go.title = "원래 메시지를 찾을 수 없어요";
  li.append(
    go,
    button(h.level === 1 ? "중요" : "기본", h.level === 1 ? "기본으로 바꾸기" : "중요로 바꾸기", () =>
      void save({ type: "PUT_HEADING", room: room!, heading: { ...h, level: h.level === 1 ? 2 : 1 } })),
    button("수정", "제목 고치기", () => { editing = h.id; draw(); }),
    button("삭제", "목차 삭제", async () => {
      await save({ type: "DELETE_HEADING", room: room!, id: h.id });
      notice.replaceChildren(`‘${h.title}’ 목차를 지웠어요. `, button("되돌리기", "삭제 되돌리기", () => {
        notice.textContent = "";
        void save({ type: "PUT_HEADING", room: room!, heading: h });
      }));
    }),
  );
  return li;
}

function drawName() {
  const name = pageName || (view?.room === room ? view.name : "") || "";
  $("name").textContent = name;
  $("name").hidden = !name;
}

/** 제목은 방에 들어온 뒤 조금 늦게 나타나고 방을 옮기면 바뀌므로 계속 확인한다. */
async function readName() {
  const target = room;
  if (!target || document.hidden) return;
  const answer = await ask({ type: "PAGE_NAME" });
  if (room !== target || answer?.room !== target || answer.name === pageName) return;
  pageName = answer.name;
  drawName();
}

function draw() {
  main.hidden = !room;
  $("empty").hidden = Boolean(room);
  if (!room) return;
  auto.checked = Boolean(toc.auto?.on);
  $("hint").textContent = toc.auto?.on
    ? `다음 확인까지 ${Math.max(0, CHECK_EVERY - toc.auto.waiting)}턴 · 켠 뒤의 대화를 약 10턴마다 확인해 중요 사건을 목차로 만듭니다.`
    : "켜면 그 뒤의 대화부터 상황 변화를 찾아요";
  status.textContent = toc.auto?.on ? toc.status?.text ?? "" : "";
  status.className = toc.status?.kind ?? "";
  drawName();
  const items = ordered();
  $("none").hidden = items.length > 0;
  list.replaceChildren(...items.map(({ h, v }) => item(h, v?.state)));
}

function drawKey() {
  $("keyState").textContent = hasKey ? "키 저장 완료 · 빈칸으로 저장 시 삭제" : "";
}

async function connect() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const next = roomOf(tab?.url);
  if (next !== room) { editing = null; notice.textContent = ""; $("scanState").textContent = ""; view = null; pageName = ""; toc = { headings: [] }; }
  tabId = tab?.id;
  room = next;
  if (room) {
    const target = room;
    const saved = (await chrome.storage.local.get(tocKey(target)))[tocKey(target)] as Toc | undefined;
    const answer = await ask({ type: "FRAME_VIEW" });
    if (room !== target) return;
    toc = saved ?? { headings: [] };
    if (answer?.view) view = answer.view;
    // 확장을 업데이트한 뒤 제타를 새로고침하지 않으면 새 대화를 읽지 못하는데, 겉으로는 턴이 안 줄어드는 것처럼만 보인다
    if (!answer) setTimeout(() => { if (room === target && !view) notice.textContent = NOT_READY; }, 3000);
  }
  draw();
  void readName();
}

function needKey() {
  ($("settings") as HTMLDetailsElement).open = true;
  $("apiKey").focus();
  notice.textContent = "먼저 아래 AI 설정에 API 키를 넣어 주세요.";
}

$<HTMLInputElement>("turns").max = String(SCAN_MAX);
$<HTMLFormElement>("scan").onsubmit = async (e) => {
  e.preventDefault();
  if (!hasKey) return needKey();
  const target = room;
  const turns = Number($<HTMLInputElement>("turns").value);
  const ok = $("scan").querySelector("button")!;
  const state = $("scanState");
  const show = (text: string, error = false) => { state.textContent = text; state.className = error ? "error" : ""; };
  ok.disabled = true;
  notice.textContent = "";
  show(`최근 ${turns}턴을 읽고 AI에게 묻는 중이에요… 화면이 잠깐 움직여요.`);
  const r = await ask({ type: "FRAME_SCAN", turns });
  ok.disabled = false;
  if (room !== target) return show("");
  if (!r?.ok) return show(r?.error ?? NOT_READY, true);
  const near = r.near ? `\n목차는 최소 ${MIN_GAP}턴마다 생성됩니다.` : "";
  const titles = r.added.join(", ");
  show(r.added.length ? `목차 ${r.added.length}개 추가: ${titles}${/[.!?…]$/.test(titles) ? "" : "."}${near}` : near ? `추가된 목차 없음${near}` : `${r.turns}턴 안에는 뚜렷한 상황 변화가 없었어요.`);
};

auto.onchange = async () => {
  notice.textContent = "";
  if (!auto.checked) { await save({ type: "STOP_AUTO", room: room! }); return; }
  if (!hasKey) {
    auto.checked = false;
    return needKey();
  }
  const r = await ask({ type: "FRAME_START_AUTO" });
  if (!r?.ok) { auto.checked = false; notice.textContent = r?.error ?? NOT_READY; }
};

$<HTMLFormElement>("add").onsubmit = async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("title");
  const title = input.value.trim();
  const anchor = await ask({ type: "FRAME_ANCHOR" });
  if (!title || !anchor?.key) { notice.textContent = NOT_READY; return; }
  await save({ type: "PUT_HEADING", room: room!, heading: { id: crypto.randomUUID(), key: anchor.key, title, level: 2, source: "me", createdAt: Date.now() } });
  input.value = "";
  notice.textContent = "";
};

$<HTMLFormElement>("key").onsubmit = async (e) => {
  e.preventDefault();
  const input = $<HTMLInputElement>("apiKey");
  $("keyState").textContent = "확인하는 중…";
  const r = await save({ type: "SAVE_KEY", apiKey: input.value.trim() });
  if (!r?.ok) { $("keyState").textContent = r?.error ?? "저장하지 못했어요."; return; }
  hasKey = Boolean(input.value.trim());
  input.value = "";
  notice.textContent = "";
  drawKey();
};

$("debug").onclick = async () => {
  const info = room ? await ask({ type: "FRAME_DEBUG" }) : undefined;
  await navigator.clipboard.writeText(JSON.stringify({ title: { page: Boolean(pageName), frame: Boolean(view?.name) }, ...(info ?? { connected: false, room: Boolean(room), auto: toc.auto && { on: toc.auto.on, waiting: toc.auto.waiting } }) }));
  $("debug").textContent = "복사했어요";
  setTimeout(() => { $("debug").textContent = "문제 확인용 정보 복사"; }, 2000);
};

chrome.storage.onChanged.addListener((changes, area) => {
  const change = room && area === "local" ? changes[tocKey(room)] : undefined;
  if (!change) return;
  toc = (change.newValue as Toc) ?? { headings: [] };
  if (!editing) draw();
});
chrome.runtime.onMessage.addListener((m: Request) => {
  if (m.type !== "VIEW" || m.view.room !== room) return;
  view = m.view;
  if (notice.textContent === NOT_READY) notice.textContent = "";
  if (!editing) draw();
});
chrome.tabs.onActivated.addListener(() => void connect());
chrome.tabs.onUpdated.addListener((id, change) => { if (id === tabId && (change.url || change.status === "complete")) void connect(); });

void chrome.storage.local.get(API_KEY).then((v) => { hasKey = Boolean(v[API_KEY]); drawKey(); });
setInterval(() => void readName(), 1000);
void connect();
