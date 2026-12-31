// 대화창을 감싼 제타 페이지에서 지금 채팅의 제목을 읽는다. 읽기만 하고 바꾸지 않는다.
import { roomOf } from "./types";
import type { FrameRequest } from "./types";
import { chatName } from "./zeta";

const titles = new Map<string, Promise<string>>();

/** 제목줄에서 못 읽을 때: 이 방 캐릭터의 소개 페이지에 적힌 제목. 한 번 읽으면 기억해 둔다. */
function titleFromProfile(): Promise<string> {
  const link = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? "";
  const plot = /\/plots\/([\w-]+)/.exec(link)?.[1];
  if (!plot) return Promise.resolve("");
  let title = titles.get(plot);
  if (!title) {
    title = fetch(`/ko/plots/${plot}/profile`)
      .then((r) => (r.ok ? r.text() : ""))
      .then((html) => new DOMParser().parseFromString(html, "text/html").querySelector("h3")?.textContent?.trim() ?? "")
      .catch(() => "");
    titles.set(plot, title);
    void title.then((t) => { if (!t) setTimeout(() => titles.delete(plot), 30_000); }); // 실패하면 잠시 뒤 다시
  }
  return title;
}

chrome.runtime.onMessage.addListener((message: FrameRequest, _sender, reply) => {
  if (message.type !== "PAGE_NAME") return false;
  const room = roomOf(location.href);
  const shown = chatName();
  void (shown ? Promise.resolve(shown) : titleFromProfile()).then((name) => reply({ room, name }));
  return true;
});
