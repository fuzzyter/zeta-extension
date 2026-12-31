// 저장과 AI 호출을 맡는다. 목차는 여기서만 고쳐서, 자동 생성과 직접 편집이 서로 덮어쓰지 않게 한다.
import { checkKey, Declined, explain, explainScan, findChange, findChanges } from "./ai";
import { addLines, emptyBuffer, farEnough, finished, isDue, markChecked, pickApart, waiting, windowOf } from "./turns";
import type { Buffer } from "./turns";
import { API_KEY as KEY, bufKey, roomOf, tocKey } from "./types";
import type { Heading, Request, Toc } from "./types";

const store = chrome.storage.local;
const getToc = async (room: string): Promise<Toc> => ((await store.get(tocKey(room)))[tocKey(room)] as Toc) ?? { headings: [] };
const getBuf = async (room: string) => (await store.get(bufKey(room)))[bufKey(room)] as Buffer | undefined;
const getApiKey = async () => ((await store.get(KEY))[KEY] as string) || "";

let queue: Promise<unknown> = Promise.resolve();
/** 저장 작업을 한 줄로 세운다. */
function inOrder<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}
const editToc = (room: string, edit: (toc: Toc) => void | Promise<void>) =>
  inOrder(async () => {
    const toc = await getToc(room);
    await edit(toc);
    await store.set({ [tocKey(room)]: toc });
    return { toc };
  });

const working = new Map<string, AbortController>();

async function analyze(room: string) {
  if (working.has(room)) return;
  const control = new AbortController();
  working.set(room, control);
  // 크롬은 조용한 백그라운드를 30초쯤 뒤에 끄므로, 답을 기다리는 동안 깨어 있게 한다
  const awake = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  try {
    const buf = await getBuf(room);
    const { auto, headings } = await getToc(room);
    if (!buf || !auto?.on || buf.period !== auto.period || !isDue(buf)) return;
    const same = (toc: Toc) => toc.auto?.on === true && toc.auto.period === buf.period;
    const apiKey = await getApiKey();
    if (!apiKey) {
      await editToc(room, (toc) => { toc.status = { kind: "error", text: "API 키를 넣으면 자동 목차를 만들 수 있어요." }; });
      return;
    }
    const lines = windowOf(buf);
    const upTo = finished(buf);
    // 켜기 전 대화의 내용이 새어 나가지 않도록, 이번에 켠 뒤 AI가 만든 제목만 참고로 보낸다
    const earlier = headings.filter((h) => h.source === "ai" && h.period === buf.period);
    await editToc(room, (toc) => { toc.status = { kind: "busy", text: "상황 변화를 찾는 중이에요…" }; });

    let found: Awaited<ReturnType<typeof findChange>> = null;
    let failure: unknown = null;
    try {
      found = await findChange(apiKey, lines, earlier.slice(-8).map((h) => `${h.level === 1 ? "중요" : "기본"}: ${h.title}`), control.signal);
    } catch (e) {
      failure = e;
    }
    if (control.signal.aborted) return;
    await editToc(room, async (toc) => {
      if (!same(toc)) return;
      const latest = await getBuf(room);
      if (!latest || latest.period !== buf.period) return;
      if (failure && !(failure instanceof Declined)) {
        toc.status = { kind: "error", text: explain(failure) };
        return; // 확인한 것으로 치지 않아 다음 턴에 다시 시도한다
      }
      const line = found && lines[found.start - 1];
      if (found && line && farEnough(latest, line.turn) && !toc.headings.some((h) => h.key === line.key)) {
        toc.headings.push({
          id: crypto.randomUUID(), key: line.key, title: found.title,
          level: earlier.length ? found.level : 1, // 첫 목차는 항상 중요
          source: "ai", createdAt: Date.now(), period: buf.period,
        });
        latest.lastHeading = line.turn;
        toc.status = { kind: "ok", text: `새 목차: ${found.title}` };
      } else {
        toc.status = failure ? { kind: "error", text: explain(failure) } : { kind: "ok", text: "최근 구간에는 큰 상황 변화가 없었어요." };
      }
      markChecked(latest, upTo);
      toc.auto!.waiting = waiting(latest);
      await store.set({ [bufKey(room)]: latest });
    });
  } finally {
    clearInterval(awake);
    working.delete(room);
  }
}

const scanning = new Set<string>();

/** 최근 대화를 바로 검사한다. 자동 목차를 켰는지와 상관없고, 자동 목차의 턴 세기도 건드리지 않는다. */
async function scanNow({ room, lines, taken }: Extract<Request, { type: "SCAN" }>): Promise<{ ok: boolean; error?: string; added?: string[]; near?: number }> {
  if (scanning.has(room)) return { ok: false, error: "이미 찾고 있어요." };
  const apiKey = await getApiKey();
  if (!apiKey) return { ok: false, error: "먼저 AI 설정에 API 키를 넣어 주세요." };
  scanning.add(room);
  const awake = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000);
  try {
    const marked = lines.flatMap((l, i) => (taken.includes(l.turn) ? [i + 1] : []));
    const found = (await findChanges(apiKey, lines, marked)).map((f) => ({ ...f, key: lines[f.start - 1]!.key, turn: lines[f.start - 1]!.turn }));
    let added: Heading[] = [];
    await editToc(room, async (toc) => {
      // 기다리는 사이에 새로 생긴 목차도 피한다
      const since = lines.filter((l) => toc.headings.some((h) => h.key === l.key)).map((l) => l.turn);
      const first = !toc.headings.some((h) => h.source === "ai");
      const picked = pickApart(found, [...taken, ...since]);
      added = picked.map((f, i) => ({
        id: crypto.randomUUID(), key: f.key, title: f.title, level: first && i === 0 ? 1 : f.level, source: "ai", createdAt: Date.now() + i,
      }));
      toc.headings.push(...added);
      // 자동 목차도 방금 만든 목차와 간격을 지키게 한다
      const buf = await getBuf(room);
      const last = picked[picked.length - 1];
      if (!buf || !last) return;
      const shared = buf.items.map((i) => ({ at: i.turn, line: lines.find((l) => l.key === i.key) })).find((x) => x.line);
      const shift = shared ? shared.at - shared.line!.turn : finished(buf) - lines[lines.length - 1]!.turn;
      buf.lastHeading = Math.max(buf.lastHeading ?? -Infinity, last.turn + shift);
      await store.set({ [bufKey(room)]: buf });
    });
    return { ok: true, added: added.map((h) => h.title), near: found.length - added.length };
  } catch (e) {
    return { ok: false, error: explainScan(e) };
  } finally {
    clearInterval(awake);
    scanning.delete(room);
  }
}

async function handle(m: Request, sender: chrome.runtime.MessageSender): Promise<unknown> {
  switch (m.type) {
    case "GET_ROOM":
      return { room: roomOf(sender.tab?.url) };
    case "START_AUTO": {
      const period = Date.now();
      return editToc(m.room, async (toc) => {
        toc.auto = { on: true, period, tail: m.tail, waiting: 0 };
        delete toc.status;
        await store.set({ [bufKey(m.room)]: emptyBuffer(period) });
      });
    }
    case "STOP_AUTO":
      working.get(m.room)?.abort();
      return editToc(m.room, async (toc) => {
        if (toc.auto) { toc.auto.on = false; toc.auto.waiting = 0; }
        delete toc.status;
        await store.remove(bufKey(m.room)); // 모아 둔 대화도 지운다
      });
    case "REBASE":
      return editToc(m.room, (toc) => { if (toc.auto?.on && toc.auto.tail === m.from) toc.auto.tail = m.tail; });
    case "APPEND": {
      const result = await editToc(m.room, async (toc) => {
        if (!toc.auto?.on || toc.auto.tail !== m.from) return;
        const saved = await getBuf(m.room);
        const buf = saved?.period === toc.auto.period ? saved : emptyBuffer(toc.auto.period);
        addLines(buf, m.lines);
        toc.auto.tail = m.tail;
        toc.auto.waiting = waiting(buf);
        await store.set({ [bufKey(m.room)]: buf });
      });
      void analyze(m.room);
      return result;
    }
    case "RETEXT":
      return inOrder(async () => {
        const buf = await getBuf(m.room);
        const item = buf?.items.find((i) => i.key === m.line.key);
        if (!buf || !item) return;
        item.text = m.line.text;
        await store.set({ [bufKey(m.room)]: buf });
      });
    case "PUT_HEADING":
      return editToc(m.room, (toc) => {
        const at = toc.headings.findIndex((h) => h.id === m.heading.id);
        if (at >= 0) toc.headings[at] = m.heading;
        else toc.headings.push(m.heading);
      });
    case "DELETE_HEADING":
      return editToc(m.room, (toc) => { toc.headings = toc.headings.filter((h) => h.id !== m.id); });
    case "SCAN":
      return scanNow(m);
    case "SAVE_KEY":
      if (!m.apiKey) { await store.remove(KEY); return { ok: true }; }
      try {
        await checkKey(m.apiKey);
      } catch (e) {
        return { ok: false, error: explain(e) };
      }
      await store.set({ [KEY]: m.apiKey });
      return { ok: true };
  }
}

chrome.runtime.onMessage.addListener((m: Request, sender, reply) => {
  if (m.type === "VIEW") return false; // 패널이 받는 알림
  if (m.type === "OPEN_PANEL") {
    if (sender.tab?.id) void chrome.sidePanel.open({ tabId: sender.tab.id }); // 누른 직후에만 열 수 있어 바로 부른다
    return false;
  }
  handle(m, sender).then(reply, () => reply(undefined));
  return true;
});

// 크롬의 우클릭 메뉴. 대화창 안에서만 보인다.
chrome.runtime.onInstalled.addListener(() => {
  void store.remove("apiKey"); // 0.2 버전까지 쓰던 다른 회사의 키는 더 쓰지 않으므로 남겨 두지 않는다
  chrome.contextMenus.removeAll(() => chrome.contextMenus.create({
    id: "add-heading", title: "이 대화에 목차 추가", contexts: ["page", "selection", "image", "link"],
    documentUrlPatterns: ["https://frame.pingpong.ai/*"],
  }));
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === "add-heading" && tab?.id) void chrome.tabs.sendMessage(tab.id, { type: "FRAME_ADD_HERE" }, { frameId: info.frameId ?? 0 }).catch(() => {});
});

void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.url) void chrome.tabs.sendMessage(tabId, { type: "ROOM", room: roomOf(tab.url) }).catch(() => {});
});
