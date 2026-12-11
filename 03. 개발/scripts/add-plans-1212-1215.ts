/**
 * 12/12~12/15 입고예정 등록 — 용인1센터(YI1)만 (시험용 로컬 DB 전용, 2026-12-11 Sol 요청)
 * 실행: npm run check:test -- scripts/add-plans-1212-1215.ts   ※ 한 번만 실행한다
 * 건수: 12/12 35 · 12/13 38 · 12/14 34 · 12/15 30. 화주사 담당자가 지금 시각으로 저장 → 승인대기로 둔다(승인하지 않는다).
 * 품목 줄 3~7개, 수량은 fill-dummy-1211.ts와 같은 범위.
 * 두 번 쌓이지 않게: 입고예정 메모 MEMO가 이미 있으면 아무것도 하지 않고 끝낸다.
 */
import "dotenv/config";
import { db } from "@/server/db";
import { savePlan, type PlanActor } from "@/server/plans/service";
import { minExpiryDays } from "@/server/plans/entry";
import { todayKst } from "@/lib/format";

const MEMO = "12/12~12/15 입고예정(시험)";
const CENTER = "YI1";
const PLAN: Record<string, number> = { "2026-12-12": 35, "2026-12-13": 38, "2026-12-14": 34, "2026-12-15": 30 };
const SKIP_LOGIN = new Set(["hf.lee.sol"]);

let seed = 20261212;
const rand = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const randInt = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const shuffle = <T>(xs: T[]) => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function main() {
  if (todayKst() !== "2026-12-11") throw new Error(`오늘(${todayKst()})이 2026-12-11이 아닙니다.`);
  const already = await db.inboundPlan.count({ where: { memo: MEMO } });
  if (already) {
    console.log(`이미 이 스크립트가 만든 입고예정이 ${already}건 있습니다. 아무것도 하지 않고 끝냅니다.`);
    return;
  }
  const center = await db.center.findUniqueOrThrow({ where: { code: CENTER } });
  const links = await db.clientCenter.findMany({ where: { centerCode: CENTER } });
  const parties: { name: string; staff: PlanActor; items: { id: number; unit: "EA" | "BOX" | "PLT"; expiryManaged: boolean; lotManaged: boolean }[] }[] = [];
  for (const l of links) {
    const u = await db.user.findFirst({ where: { clientId: l.clientId, isActive: true, roles: { has: "SHIPPER_STAFF" }, loginId: { notIn: [...SKIP_LOGIN] } }, orderBy: { id: "asc" } });
    if (!u) continue;
    const items = await db.item.findMany({ where: { clientId: l.clientId, isActive: true }, include: { uoms: true }, orderBy: { id: "asc" } });
    const rows = items.filter((i) => i.uoms.some((x) => x.unit === i.baseUnit)).map((i) => ({ id: i.id, unit: i.baseUnit, expiryManaged: i.expiryManaged, lotManaged: i.lotManaged }));
    if (rows.length < 3) continue;
    const client = await db.client.findUniqueOrThrow({ where: { id: l.clientId } });
    parties.push({ name: client.name, staff: { id: u.id, name: u.name, roles: u.roles, clientId: u.clientId, centerId: u.centerId }, items: rows });
  }
  console.log(`센터 ${center.name} · 화주사 ${parties.map((p) => p.name).join(", ")}`);
  const minDays = await minExpiryDays();
  const fails: string[] = [];
  const tally: Record<string, Record<string, number>> = {};
  for (const [day, n] of Object.entries(PLAN)) {
    tally[day] = {};
    for (let i = 0; i < n; i++) {
      const p = pick(parties);
      const items = shuffle(p.items).slice(0, randInt(3, Math.min(7, p.items.length)));
      const expiry = addDays(day, minDays + randInt(30, 150));
      const r = await savePlan(p.staff, {
        centerId: center.id,
        planDate: day,
        memo: MEMO,
        lines: items.map((it) => ({
          itemId: it.id,
          unit: it.unit,
          qty: it.unit === "EA" ? randInt(6, 30) * 10 : randInt(8, 60),
          expiryDate: it.expiryManaged ? expiry : null,
          lotNo: it.lotManaged ? `LT${day.replaceAll("-", "").slice(2)}${randInt(10, 99)}` : null,
        })),
      } as Parameters<typeof savePlan>[1]);
      if (!r.ok) fails.push(`${day} ${p.name}: [${r.code}] ${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
      else tally[day][p.name] = (tally[day][p.name] ?? 0) + 1;
    }
  }
  for (const [day, t] of Object.entries(tally)) console.log(`${day}: ${Object.values(t).reduce((a, b) => a + b, 0)}건 — ${JSON.stringify(t)}`);
  console.log(`실패 ${fails.length}건`);
  for (const f of fails) console.log(`  ${f}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
