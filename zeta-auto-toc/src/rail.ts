// 스크롤바 자리에 붙는 목차. 제타 화면과 스타일이 섞이지 않도록 별도 영역(Shadow DOM)에 그린다.
import { thumbSize, toTrack } from "./layout";

/** at: 목차가 가리키는 지점(대화 맨 위에서부터의 거리) */
export interface Mark { id: string; title: string; level: 1 | 2; at: number }
export interface Scene {
  box: DOMRect; width: number; safeTop: number; contentHeight: number; viewHeight: number; scrolled: number;
  marks: Mark[]; current: string | null; hidden: { id: string; title: string }[];
}
interface Actions { scrollTo(top: number): void; jump(id: string): void; openPanel(): void }

const HEAD = 44; // 위쪽 버튼과 +n 이 들어가는 자리
const GAP = 22; // 제목끼리 겹치지 않게 두는 최소 간격

const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.rail{position:fixed;user-select:none;z-index:2147483000;font:500 12px/18px Pretendard,'Malgun Gothic',sans-serif;color:#eee}
.rail[hidden]{display:none}
button{all:unset;box-sizing:border-box;cursor:pointer}
button:focus-visible{outline:2px solid #b9a5ff}
.open{position:absolute;top:2px;right:0;width:20px;height:18px;text-align:center;border-radius:5px;background:#2b2736e6}
.more{position:absolute;z-index:1;right:20px;padding:2px 9px;height:22px;border-radius:11px;box-shadow:0 1px 6px #0006;background:#8f73f5;color:#fff;font-weight:700;white-space:nowrap}
.more[hidden]{display:none}
.track{position:absolute;left:0;right:0;bottom:0;top:${HEAD}px;background:#8882;border-radius:7px;touch-action:none}
.thumb{position:absolute;left:3px;right:3px;border-radius:5px;background:#aaa9}
.track:hover .thumb{background:#ccca}
.mark{position:absolute;right:0;height:0;width:14px}
.mark::before{content:'';position:absolute;inset:-6px 0}
.tick{position:absolute;right:1px;top:-1px;width:9px;height:2px;border-radius:2px;background:#b9a5ff}
.big .tick{width:13px;height:4px;top:-2px;background:#ffd166}
.label{position:absolute;right:18px;top:0;max-width:210px;padding:1px 8px;border-radius:7px;background:#221f2bf0;color:#ddd;
 white-space:nowrap;overflow:hidden;text-overflow:ellipsis;opacity:0;pointer-events:none;transition:opacity .15s}
.big .label{font-weight:700;color:#fff}
.now .label{background:#7257d6;color:#fff}
.now.big .label{background:#ffd166;color:#2a2110}
.awake .label,.rail:hover .label{opacity:1;pointer-events:auto}
@media (prefers-reduced-motion:reduce){.label{transition:none}}
`;

export function createRail(actions: Actions) {
  let host: HTMLElement | null = null;
  let el: Record<"rail" | "more" | "track" | "thumb" | "marks", HTMLElement>;
  let scene: Scene | null = null;
  let signature = "";
  let sleep = 0;
  let dragging = false;
  let dragRatio: number | null = null; // 끄는 동안 손잡이가 있어야 할 비율

  function mount() {
    if (host?.isConnected) return;
    host = document.createElement("div");
    host.id = "zeta-auto-toc";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `<style>${CSS}</style><nav class="rail" aria-label="대화 목차" hidden>
      <button class="open" title="목차 모아보기" aria-label="목차 모아보기">☰</button>
      <button class="more" hidden></button>
      <div class="track"><div class="thumb"></div><div class="marks"></div></div></nav>`;
    const pick = (c: string) => root.querySelector<HTMLElement>(`.${c}`)!;
    el = { rail: pick("rail"), more: pick("more"), track: pick("track"), thumb: pick("thumb"), marks: pick("marks") };
    signature = "";
    pick("open").onclick = actions.openPanel;
    el.more.onclick = () => { const next = scene?.hidden[scene.hidden.length - 1]; if (next) actions.jump(next.id); };
    drag();
    document.documentElement.append(host);
  }

  function drag() {
    let grab = 0;
    let mark: string | null = null; // 목차 표시를 누른 채 아직 움직이지 않았으면 그 목차
    let startY = 0;
    const move = (e: PointerEvent) => {
      if (!dragging || !scene) return;
      if (mark !== null) {
        if (Math.abs(e.clientY - startY) <= 3) return;
        mark = null; // 움직였으니 누르기가 아니라 끌기다
      }
      const rect = el.track.getBoundingClientRect();
      const size = thumbSize(scene.contentHeight, scene.viewHeight, rect.height);
      const room = Math.max(1, rect.height - size);
      dragRatio = Math.min(1, Math.max(0, (e.clientY - rect.top - grab) / room));
      el.thumb.style.top = `${dragRatio * room}px`;
      actions.scrollTo(dragRatio * (scene.contentHeight - scene.viewHeight));
    };
    el.track.onpointerdown = (e) => {
      const target = e.target as HTMLElement;
      if (e.button !== 0 || target.closest(".label")) return;
      e.stopPropagation();
      const thumb = el.thumb.getBoundingClientRect();
      grab = e.clientY >= thumb.top && e.clientY <= thumb.bottom ? e.clientY - thumb.top : thumb.height / 2;
      startY = e.clientY;
      dragging = true;
      dragRatio = null;
      el.track.setPointerCapture(e.pointerId);
      mark = target.closest<HTMLElement>(".mark")?.dataset.id ?? null;
      if (mark === null) move(e);
    };
    el.track.onpointermove = move;
    const end = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      if (dragRatio !== null && scene) actions.scrollTo(dragRatio * (scene.contentHeight - scene.viewHeight));
      else if (mark !== null && e.type === "pointerup") actions.jump(mark);
      dragRatio = null;
      mark = null;
    };
    el.track.onpointerup = el.track.onpointercancel = el.track.onlostpointercapture = end;
    // 끄는 동안 채팅 글자가 선택되거나 브라우저의 끌어 옮기기가 시작되어 손잡이를 놓치지 않게 한다
    el.track.onmousedown = (e) => e.preventDefault();
    el.track.ondragstart = (e) => e.preventDefault();
  }

  return {
    /** 끄는 중에는 숨기지 않는다. 숨기면 브라우저가 잡고 있던 손잡이를 놓아 버린다. */
    hide() { if (host && !dragging) el.rail.hidden = true; },
    /** 스크롤하는 동안 제목을 잠깐 보여 준다. */
    wake() {
      if (!host) return;
      el.rail.classList.add("awake");
      clearTimeout(sleep);
      sleep = window.setTimeout(() => el.rail.classList.remove("awake"), 1500);
    },
    draw(next: Scene) {
      mount();
      scene = next;
      el.rail.hidden = false;
      const track = Math.max(0, next.box.height - HEAD);
      Object.assign(el.rail.style, { left: `${next.box.right - next.width}px`, width: `${next.width}px`, top: `${next.box.top}px`, height: `${next.box.height}px` });
      const thumb = thumbSize(next.contentHeight, next.viewHeight, track);
      const place = (at: number) => toTrack(at, next.contentHeight, next.viewHeight, track, thumb);
      el.thumb.style.height = `${thumb}px`;
      const ratio = dragRatio ?? next.scrolled / Math.max(1, next.contentHeight - next.viewHeight);
      el.thumb.style.top = `${Math.min(1, Math.max(0, ratio)) * (track - thumb)}px`;

      el.more.hidden = next.hidden.length === 0;
      const moreTop = Math.max(2, next.safeTop - next.box.top);
      el.more.style.top = `${moreTop}px`;
      el.more.textContent = `+${next.hidden.length}`;
      el.more.title = `아직 불러오지 않은 목차 ${next.hidden.length}개 · 누르면 가장 가까운 곳으로 이동`;

      const now = JSON.stringify(next.marks.map((m) => [m.id, m.title, m.level]));
      if (now !== signature) {
        signature = now;
        el.marks.replaceChildren(...next.marks.map((m) => {
          const b = document.createElement("button");
          b.className = `mark ${m.level === 1 ? "big" : ""}`;
          b.dataset.id = m.id;
          b.title = m.title;
          const tick = document.createElement("span");
          tick.className = "tick";
          const label = document.createElement("span");
          label.className = "label";
          label.textContent = m.title;
          b.append(tick, label);
          b.onclick = () => actions.jump(m.id);
          return b;
        }));
      }
      // 표시(선)는 항상 정확한 위치에 두고, 제목 글자만 겹치지 않게 조금 밀어낸다
      const ys = next.marks.map((m) => place(m.at));
      const labels = ys.map((y) => y - 10);
      if (next.hidden.length && labels.length) labels[0] = Math.max(labels[0]!, moreTop + 26 - HEAD); // +n 과 겹치지 않게
      for (let i = 1; i < labels.length; i++) labels[i] = Math.max(labels[i]!, labels[i - 1]! + GAP);
      let limit = track - 20;
      for (let i = labels.length - 1; i >= 0; i--) { labels[i] = Math.min(labels[i]!, limit); limit = labels[i]! - GAP; }
      [...el.marks.children].forEach((node, i) => {
        const b = node as HTMLElement;
        b.style.top = `${ys[i]}px`;
        b.classList.toggle("now", next.marks[i]!.id === next.current);
        (b.lastElementChild as HTMLElement).style.top = `${labels[i]! - ys[i]!}px`;
      });
    },
  };
}
