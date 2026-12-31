/** 목차 하나. key 는 붙어 있는 메시지, level 1 = 중요, 2 = 기본. */
export interface Heading {
  id: string;
  key: string;
  title: string;
  level: 1 | 2;
  source: "ai" | "me";
  createdAt: number;
  /** AI가 만든 경우, 어느 "켜짐" 구간에서 나왔는지 */
  period?: number;
}

export interface Auto {
  on: boolean;
  /** 켤 때마다 바뀌는 번호(켠 시각). 끄고 다시 켜면 이전 구간과 섞이지 않는다. */
  period: number;
  /** 여기까지는 이미 처리했거나, 켜기 전이라 읽지 않는 메시지 */
  tail: string;
  /** 마지막 확인 뒤로 쌓인 턴 수 */
  waiting: number;
}

export interface Toc {
  headings: Heading[];
  auto?: Auto;
  status?: { kind: "ok" | "busy" | "error"; text: string };
}

export interface Line {
  key: string;
  role: "me" | "bot";
  text: string;
}

/** 화면 쪽이 패널에 알려 주는 목차별 현재 상태 */
export interface HeadingView {
  id: string;
  /** 대화 안 순서. 음수 = 아직 불러오지 않은 더 옛날 대화, null = 아직 모름 */
  index: number | null;
  state: "loaded" | "unloaded" | "missing";
}

export interface View {
  room: string;
  /** 대화창 안에 제목줄이 있을 때 거기 적힌 채팅 제목. 없으면 빈 문자열 */
  name: string;
  items: HeadingView[];
  currentId: string | null;
}

export type Request =
  | { type: "GET_ROOM" }
  | { type: "OPEN_PANEL" }
  | { type: "START_AUTO"; room: string; tail: string }
  | { type: "STOP_AUTO"; room: string }
  | { type: "REBASE"; room: string; from: string; tail: string }
  | { type: "APPEND"; room: string; from: string; tail: string; lines: Line[] }
  | { type: "RETEXT"; room: string; line: Line }
  | { type: "PUT_HEADING"; room: string; heading: Heading }
  | { type: "DELETE_HEADING"; room: string; id: string }
  /** 최근 대화를 지금 바로 검사한다. taken: 이미 목차가 있는 턴. lines 의 턴 번호와 같은 기준이며, 검사 구간보다 앞이면 0 이하다 */
  | { type: "SCAN"; room: string; lines: (Line & { turn: number })[]; taken: number[] }
  | { type: "SAVE_KEY"; apiKey: string }
  | { type: "VIEW"; view: View };

/** 패널 → 대화창 */
export type FrameRequest =
  | { type: "FRAME_VIEW" }
  | { type: "FRAME_START_AUTO" }
  | { type: "FRAME_JUMP"; id: string }
  | { type: "FRAME_SCAN"; turns: number }
  | { type: "FRAME_ANCHOR" }
  /** 대화창이 아니라 바깥 제타 페이지가 답한다 */
  | { type: "PAGE_NAME" }
  /** 문제를 찾기 위한 상태. 대화 내용은 담지 않는다 */
  | { type: "FRAME_DEBUG" }
  /** 크롬 우클릭 메뉴에서 "목차 추가"를 골랐다 */
  | { type: "FRAME_ADD_HERE" };

/** 제미나이 API 키를 저장하는 이름 */
export const API_KEY = "geminiKey";
export const tocKey = (room: string) => `toc:${room}`;
export const chainKey = (room: string) => `chain:${room}`;
export const bufKey = (room: string) => `buf:${room}`;
export const roomOf = (url?: string) => /^https:\/\/zeta-ai\.io\/.*?rooms\/([\w-]+)/.exec(url ?? "")?.[1] ?? null;
