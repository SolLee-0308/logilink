/**
 * 12/02 입고예정 승인·반려 (시험용 로컬 DB 전용, 2026-12-01 Sol 요청)
 * 실행: npm run check:test -- scripts/approve-plans-1202.ts
 * 입고예정일 2026-12-02 승인대기 건을 모두 승인하고, 1건(용인1센터 첫 건)만 반려한다(R02 수량 확인 필요).
 * 두 번 실행 방지: 12/02 입고예정 중 이미 승인·반려된 건이 있으면 아무것도 하지 않는다.
 */
import "dotenv/config";
import { db } from "@/server/db";
import { approvePlan, rejectPlan, type PlanActor } from "@/server/plans/service";

const DAY = new Date("2026-12-02T00:00:00Z");
const APPROVER: Record<string, string> = { YI1: "kim.haneul", IC2: "jung.minseo", INC3: "kim.seojin" };

async function actor(loginId: string): Promise<PlanActor> {
  const u = await db.user.findUniqueOrThrow({ where: { loginId } });
  return { id: u.id, name: u.name, roles: u.roles, clientId: u.clientId, centerId: u.centerId };
}

async function main() {
  const done = await db.inboundPlan.count({ where: { planDate: DAY, status: { notIn: ["WAITING"] } } });
  if (done) {
    console.log(`12/02 입고예정 중 이미 처리된 건이 ${done}건 있습니다. 두 번 처리하지 않도록 끝냅니다.`);
    return;
  }
  const plans = await db.inboundPlan.findMany({
    where: { planDate: DAY, status: "WAITING" },
    include: { center: { select: { code: true } }, client: { select: { name: true } } },
    orderBy: { id: "asc" },
  });
  const target = plans.find((p) => p.center.code === "YI1") ?? plans[0];
  let approved = 0;
  const fails: string[] = [];
  for (const p of plans) {
    const me = await actor(APPROVER[p.center.code]);
    const r =
      p.id === target.id
        ? await rejectPlan(me, { id: p.id, version: p.version, reasonCode: "R02", reasonText: "품목별 수량을 화주사 발주서와 다시 맞춰 주세요." })
        : await approvePlan(me, { id: p.id, version: p.version });
    if (!r.ok) fails.push(`${p.planNo}: [${r.code}] ${r.error}`);
    else if (p.id !== target.id) approved++;
  }
  console.log(`대상 ${plans.length}건 · 승인 ${approved} · 반려 1(${target.planNo} · ${target.center.code} · ${target.client.name}) · 실패 ${fails.length}`);
  for (const f of fails) console.log(`  ${f}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
