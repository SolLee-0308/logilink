/**
 * 12/12 용인1센터 한결라이프 푸드 입고예정 5건 — 승인대기 (2026-12-12 Sol 요청, 외부 공유 체험용)
 * 시연 DB와 시험 DB에 각각 한 번씩 실행한다.
 *   시험: npm run check:test -- scripts/add-plans-1212-share.ts
 *   시연: DATABASE_URL·DIRECT_URL을 .env.demo 값으로 넣고 npx tsx --conditions=react-server scripts/add-plans-1212-share.ts
 * 한결라이프 푸드 담당자(hf.jang.yerin, 기본 센터 용인1)가 지금 시각으로 저장 → 승인하지 않는다(tpl.demo가 승인해 볼 수 있게).
 * 두 번 쌓이지 않게: 입고예정 메모 MEMO가 이미 있으면 아무것도 하지 않고 끝낸다.
 */
import "dotenv/config";
import { db } from "@/server/db";
import { savePlan, type PlanActor } from "@/server/plans/service";
import { minExpiryDays } from "@/server/plans/entry";
import { todayKst } from "@/lib/format";

const MEMO = "12/12 체험용 입고예정";
const DAY = "2026-12-12";
const COUNT = 5;
const STAFF = "hf.jang.yerin";

let seed = 20261299;
const rand = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const randInt = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const shuffle = <T>(xs: T[]) => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const addDays = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function main() {
  console.log(`DB 호스트: ${new URL(process.env.DATABASE_URL!).hostname}`);
  if (todayKst() !== DAY) throw new Error(`오늘(${todayKst()})이 ${DAY}이 아닙니다.`);
  const already = await db.inboundPlan.count({ where: { memo: MEMO } });
  if (already) {
    console.log(`이미 이 스크립트가 만든 입고예정이 ${already}건 있습니다. 아무것도 하지 않고 끝냅니다.`);
    return;
  }
  const center = await db.center.findUniqueOrThrow({ where: { code: "YI1" } });
  const u = await db.user.findUniqueOrThrow({ where: { loginId: STAFF }, include: { client: true } });
  if (!u.isActive || !u.roles.includes("SHIPPER_STAFF")) throw new Error(`${STAFF} 계정을 쓸 수 없습니다.`);
  const staff: PlanActor = { id: u.id, name: u.name, roles: u.roles, clientId: u.clientId, centerId: u.centerId };
  const items = (await db.item.findMany({ where: { clientId: u.clientId!, isActive: true }, include: { uoms: true }, orderBy: { id: "asc" } }))
    .filter((i) => i.uoms.some((x) => x.unit === i.baseUnit))
    .map((i) => ({ id: i.id, code: i.code, unit: i.baseUnit, expiryManaged: i.expiryManaged, lotManaged: i.lotManaged }));
  if (items.length < 3) throw new Error("한결라이프 푸드 품목이 3개 미만입니다.");
  const minDays = await minExpiryDays();

  const fails: string[] = [];
  for (let i = 0; i < COUNT; i++) {
    const pick = shuffle(items).slice(0, randInt(3, Math.min(6, items.length)));
    const expiry = addDays(DAY, minDays + randInt(30, 150));
    const r = await savePlan(staff, {
      centerId: center.id,
      planDate: DAY,
      memo: MEMO,
      lines: pick.map((it) => ({
        itemId: it.id,
        unit: it.unit,
        qty: it.unit === "EA" ? randInt(6, 30) * 10 : randInt(8, 60),
        expiryDate: it.expiryManaged ? expiry : null,
        lotNo: it.lotManaged ? `LT${DAY.replaceAll("-", "").slice(2)}${randInt(10, 99)}` : null,
      })),
    } as Parameters<typeof savePlan>[1]);
    if (!r.ok) fails.push(`[${r.code}] ${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
    else console.log(`  ${r.data!.planNo} · ${u.client!.name} · 품목 ${pick.length}줄 (${pick.map((p) => p.code).join(", ")})`);
  }
  const made = await db.inboundPlan.findMany({ where: { memo: MEMO }, select: { status: true } });
  console.log(`생성 ${made.length}건 (상태: ${[...new Set(made.map((m) => m.status))].join(", ")}) · 실패 ${fails.length}건`);
  for (const f of fails) console.log(`  ${f}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
