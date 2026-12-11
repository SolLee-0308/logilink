import "server-only";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { COMMON_SECTION, OTHER_CATEGORY, GUIDE_FILES, splitSections, type ChatOrg } from "@/domain/chatbot";

/**
 * 챗봇 안내 자료 — Sol이 검토하는 원본(저장소 `05. 매뉴얼/`)을 그대로 읽는다. 복사본을 두지 않는다.
 * 판을 올리면(v0.1 → v0.2) domain/chatbot.ts의 GUIDE_FILES 파일 이름만 바꾼다.
 *
 * 시연 사이트(Vercel)는 이 폴더를 배포하지 않지만, 시연 사이트에는 API 키가 없어 챗봇을 부르지 않으므로 읽을 일이 없다.
 */

const GUIDE_DIR = path.resolve(process.cwd(), "..", "05. 매뉴얼");

interface Parsed {
  mtimeMs: number;
  /** 섹션 id → 섹션 전문 (`## [ID] 제목` 줄 포함) */
  sections: Map<string, string>;
}

const cache = new Map<ChatOrg, Parsed>();

async function load(org: ChatOrg): Promise<Parsed> {
  const file = path.join(GUIDE_DIR, GUIDE_FILES[org]);
  const { mtimeMs } = await stat(file);
  const hit = cache.get(org);
  // 파일을 고치면 서버를 다시 켜지 않아도 새 내용을 쓴다
  if (hit && hit.mtimeMs === mtimeMs) return hit;
  const parsed = { mtimeMs, sections: splitSections(await readFile(file, "utf8")) };
  cache.set(org, parsed);
  return parsed;
}

/**
 * 고른 범위의 안내 자료 — 범위 섹션 + 공통 용어 섹션. '기타'는 자료 전체.
 * 섹션을 못 찾으면 null (자료 파일과 범위 id가 어긋난 경우).
 */
export async function guideFor(org: ChatOrg, categoryId: string): Promise<string | null> {
  const { sections } = await load(org);
  if (categoryId === OTHER_CATEGORY) return [...sections.values()].join("\n\n");
  const main = sections.get(categoryId);
  if (!main) return null;
  const common = sections.get(COMMON_SECTION[org]);
  return common && categoryId !== COMMON_SECTION[org] ? `${main}\n\n${common}` : main;
}
