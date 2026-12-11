import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CHAT_CATEGORIES, COMMON_SECTION, GUIDE_FILES, OTHER_CATEGORY, recommendCategory, splitSections, type ChatOrg } from "./chatbot";

test("안내 자료 자르기: `## [ID]` 기준, 머리말은 버림", () => {
  const s = splitSections("# 제목\n머리말\n\n## [S-A] 하나\n가\n\n## [S-B] 둘\n나\n### 소제목\n다\n");
  assert.deepEqual([...s.keys()], ["S-A", "S-B"]);
  assert.equal(s.get("S-A"), "## [S-A] 하나\n가");
  assert.ok(s.get("S-B")!.includes("### 소제목"));
});

test("안내 자료 자르기: 윈도 줄바꿈(CRLF)도 자른다", () => {
  const s = splitSections("## [T-A] 하나\r\n가\r\n## [T-B] 둘\r\n나");
  assert.deepEqual([...s.keys()], ["T-A", "T-B"]);
});

test("지금 화면 추천: 가장 길게 맞는 경로, 다른 소속 범위는 없음", () => {
  assert.equal(recommendCategory("SHIPPER", "/plans/entry"), "S-PLAN");
  assert.equal(recommendCategory("SHIPPER", "/plans/asn/12"), "S-ASN");
  assert.equal(recommendCategory("TPL", "/plans/asn-status"), "T-ASN");
  assert.equal(recommendCategory("TPL", "/master/codes"), "T-MASTER");
  assert.equal(recommendCategory("SHIPPER", "/master/codes"), null);
  assert.equal(recommendCategory("TPL", "/plans/entry"), null);
});

// 실제 안내 자료 파일에 범위 섹션이 모두 있는지 — 자료를 고치다 제목을 바꾸면 여기서 걸린다
for (const org of ["SHIPPER", "TPL"] as ChatOrg[]) {
  test(`안내 자료 ${GUIDE_FILES[org]}: 모든 범위·공통 섹션이 있음`, () => {
    const text = readFileSync(path.resolve(process.cwd(), "..", "05. 매뉴얼", GUIDE_FILES[org]), "utf8");
    const sections = splitSections(text);
    for (const c of CHAT_CATEGORIES[org]) {
      if (c.id === OTHER_CATEGORY) continue;
      assert.ok(sections.has(c.id), `${c.id} 섹션 없음`);
    }
    assert.ok(sections.has(COMMON_SECTION[org]), `${COMMON_SECTION[org]} 섹션 없음`);
  });
}
