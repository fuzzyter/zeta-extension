// 메시지를 우클릭했을 때 뜨는 작은 목차 입력창.
const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.pop{position:fixed;z-index:2147483001;padding:8px;border-radius:12px;background:#221f2b;color:#eee;border:1px solid #4a4460;
 box-shadow:0 6px 20px #0008;font:500 13px/20px Pretendard,'Malgun Gothic',sans-serif}
button{all:unset;box-sizing:border-box;cursor:pointer;padding:4px 10px;border-radius:8px;white-space:nowrap}
button:hover{background:#ffffff1a}
button:focus-visible,input:focus-visible{outline:2px solid #b9a5ff}
.form{display:grid;gap:8px;width:250px}
input{all:unset;box-sizing:border-box;width:100%;padding:5px 9px;border-radius:8px;background:#15131b;border:1px solid #4a4460;cursor:text}
.row{display:flex;gap:4px}
.error{color:#ff9d94;font-size:12px}
.error:empty{display:none}
.row .ok{margin-left:auto;background:#7257d6;color:#fff;font-weight:700}
[aria-pressed=true]{background:#8f73f540;color:#d6caff}
[data-level="1"][aria-pressed=true]{background:#ffd16640;color:#ffd166}
`;

export interface Draft { title: string; level: 1 | 2; editing: boolean }

export function createAdder() {
  let host: HTMLElement | null = null;
  const close = () => { host?.remove(); host = null; };

  function open(x: number, y: number, width: number, height: number, content: HTMLElement) {
    close();
    host = document.createElement("div");
    host.id = "zeta-auto-toc-add";
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = CSS;
    const pop = document.createElement("div");
    pop.className = "pop";
    pop.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
    pop.append(content);
    root.append(style, pop);
    // 여기서 치는 글자나 초점 이동에 제타가 반응하지 않게 한다
    for (const type of ["keydown", "keyup", "keypress", "input", "focusin", "focusout", "contextmenu"]) host.addEventListener(type, (e) => e.stopPropagation());
    document.documentElement.append(host);
  }

  document.addEventListener("pointerdown", (e) => { if (host && e.target !== host) close(); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); }, true);

  const button = (text: string, onclick: () => void) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.onclick = onclick;
    return b;
  };

  return {
    close,
    /** 제타가 자체 메뉴를 띄워 크롬 메뉴가 나오지 않을 때, 마우스 옆에 버튼을 보여 준다. */
    offer(x: number, y: number, editing: boolean, pick: () => void) {
      open(x, y - 46, 130, 40, button(editing ? "목차 고치기" : "＋ 목차 추가", pick));
    },
    form(x: number, y: number, draft: Draft, save: (title: string, level: 1 | 2) => Promise<boolean>) {
      let level = draft.level;
      // 제타 대화창은 양식 제출이 금지된 틀(sandbox) 안에 있어 <form>을 쓰면 엔터도 버튼도 막힌다. 직접 처리한다.
      const form = document.createElement("div");
      form.className = "form";
      const input = document.createElement("input");
      input.maxLength = 30;
      input.value = draft.title;
      input.placeholder = "목차 제목";
      input.setAttribute("aria-label", "목차 제목");
      const row = document.createElement("div");
      row.className = "row";
      const levels = ([2, 1] as const).map((n) => {
        const b = button(n === 1 ? "중요" : "기본", () => { level = n; paint(); });
        b.dataset.level = String(n);
        return b;
      });
      const paint = () => levels.forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.level) === level)));
      paint();
      const error = document.createElement("div");
      error.className = "error";
      error.setAttribute("role", "alert");
      let busy = false;
      const submit = async () => {
        const title = input.value.trim();
        if (busy) return;
        if (!title) { error.textContent = "제목을 적어 주세요."; input.focus(); return; }
        busy = true;
        const mine = host;
        const saved = await save(title, level);
        busy = false;
        if (host !== mine) return; // 그사이 닫았다
        if (saved) close();
        else error.textContent = "저장하지 못했어요. 제타 페이지를 새로고침해 주세요.";
      };
      const ok = button(draft.editing ? "저장" : "추가", () => void submit());
      ok.className = "ok";
      input.onkeydown = (e) => {
        // 한글을 조합하는 중의 엔터는 글자를 확정하는 것이므로 넘어간다
        if (e.key !== "Enter" || e.isComposing) return;
        e.preventDefault();
        void submit();
      };
      row.append(...levels, ok);
      form.append(input, row, error);
      open(x, y, 268, 90, form);
      input.focus();
      input.select();
    },
  };
}
