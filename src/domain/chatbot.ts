/**
 * 도움말 챗봇 — 사용법 안내만 (2026-11-17·11-21·11-28 Sol 결정)
 *
 * - 사용자가 질문 범위를 먼저 고르고, 그 범위의 안내 자료 안에서만 답한다. '기타'는 역할의 자료 전체를 넣는다.
 * - 화주사에게는 3PL 범위를, 3PL에게는 화주사 범위를 보이지 않는다. PDA 범위는 두지 않는다(웹 메뉴만).
 * - 대화 내용은 저장하지 않는다. 사용 횟수만 센다.
 *
 * 범위 id는 안내 자료 파일(05. 매뉴얼/챗봇안내자료-*.md)의 `## [ID] 제목`과 같아야 한다.
 */

export type ChatOrg = "SHIPPER" | "TPL";

export interface ChatCategory {
  /** 안내 자료의 섹션 id. "OTHER"는 기타(자료 전체) */
  id: string;
  label: string;
  /** 이 화면에 있으면 맨 위에 추천으로 띄운다 (경로 앞부분) */
  paths: string[];
}

export const OTHER_CATEGORY = "OTHER";

export const CHAT_CATEGORIES: Record<ChatOrg, ChatCategory[]> = {
  SHIPPER: [
    { id: "S-START", label: "시작하기·대시보드", paths: ["/dashboard"] },
    { id: "S-ITEM", label: "품목 조회·등록 요청", paths: ["/master/items", "/master/item-requests"] },
    { id: "S-PLAN", label: "입고예정 등록·수정·취소", paths: ["/plans/entry"] },
    { id: "S-PROGRESS", label: "입고예정 진행·잔량", paths: ["/plans/inquiry"] },
    { id: "S-ASN", label: "ASN 등록·상차지시서", paths: ["/plans/asn"] },
    { id: "S-RESULT", label: "상차·검수 결과 확인", paths: [] },
    { id: OTHER_CATEGORY, label: "기타", paths: [] },
  ],
  TPL: [
    { id: "T-START", label: "시작하기·대시보드", paths: ["/dashboard"] },
    { id: "T-MASTER", label: "기준정보", paths: ["/master"] },
    { id: "T-APPROVE", label: "입고 승인·반려", paths: ["/plans/approval"] },
    { id: "T-PLAN", label: "입고예정 조회·승인 건 취소·잔량", paths: ["/plans/inquiry"] },
    { id: "T-ASN", label: "ASN·상차 현황", paths: ["/plans/asn-status"] },
    { id: "T-RCV", label: "입고검수 실적·입고취소", paths: ["/rcv-results"] },
    { id: "T-CLOSE", label: "잔량 종결·일마감", paths: ["/closing"] },
    { id: OTHER_CATEGORY, label: "기타", paths: [] },
  ],
};

/** 공통 용어·상태 섹션 — '기타'가 아닐 때도 함께 넣는다 (상태 이름을 물어볼 때가 많아서) */
export const COMMON_SECTION: Record<ChatOrg, string> = { SHIPPER: "S-COMMON", TPL: "T-COMMON" };

/** 한도 (2026-11-21 Sol 확정) */
export const CHAT_LIMITS = {
  /** 1인 하루 질문 수 (한국 시간 자정에 초기화) */
  perDay: 15,
  /** 대화 1회 문답 수 — 넘으면 새 대화를 시작한다 */
  perConversation: 10,
  /** 답변 최대 글자 수 */
  answerChars: 500,
  /** 질문 최대 글자 수 */
  questionChars: 300,
} as const;

const isOn = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** 지금 화면에 맞는 범위 — 가장 길게 맞는 경로 (예: /plans/asn-status는 /plans/asn보다 우선) */
export function recommendCategory(org: ChatOrg, pathname: string): string | null {
  let best: { id: string; len: number } | null = null;
  for (const c of CHAT_CATEGORIES[org]) {
    for (const p of c.paths) {
      if (isOn(pathname, p) && (!best || p.length > best.len)) best = { id: c.id, len: p.length };
    }
  }
  return best?.id ?? null;
}

export const categoryOf = (org: ChatOrg, id: string) => CHAT_CATEGORIES[org].find((c) => c.id === id) ?? null;

/** `## [ID] 제목`으로 자른다. 첫 섹션 앞의 머리말은 버린다 */
export function splitSections(text: string): Map<string, string> {
  const out = new Map<string, string>();
  const re = /^## \[([A-Z]+-[A-Z]+)\][^\n]*$/gm;
  const heads = [...text.matchAll(re)];
  heads.forEach((m, i) => {
    const end = i + 1 < heads.length ? heads[i + 1].index : text.length;
    out.set(m[1], text.slice(m.index, end).trim());
  });
  return out;
}

/** 안내 자료 파일 (저장소 `05. 매뉴얼/`) — 판을 올리면 이름만 바꾼다 */
export const GUIDE_FILES: Record<ChatOrg, string> = {
  SHIPPER: "챗봇안내자료-화주사_v0.1.md",
  // v0.2: 비밀번호 변경은 '관리자에게 초기화 요청'으로 통일 (2026-11-28 Sol)
  TPL: "챗봇안내자료-3PL_v0.2.md",
};
