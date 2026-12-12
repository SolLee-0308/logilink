/**
 * 12/12 용인1센터 입고예정 30건 승인 (시험용 로컬 DB 전용, 2026-12-11 Sol 요청)
 * 실행: npm run check:test -- scripts/approve-plans-1212.ts   ※ 한 번만 실행한다
 * 승인대기 35건 중 30건을 무작위로 골라 kim.haneul(용인1센터)로 지금 시각에 승인한다. 나머지는 승인대기로 둔다.
 * 두 번 실행 방지: 12/12 용인1센터 입고예정 중 이미 승인된 건이 있으면 아무것도 하지 않는다.
 */
import "dotenv/config";
import { db } from "@/server/db";
import { approvePlan } from "@/server/plans/service";

const DAY = new Date("2026-12-12T00:00:00Z");
const COUNT = 30;

let seed = 20261213;
const rand = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};

async function main() {
  const center = await db.center.findUniqueOrThrow({ where: { code: "YI1" } });
  const done = await db.inboundPlan.count({ where: { centerId: center.id, planDate: DAY, status: { not: "WAITING" } } });
  if (done) {
    console.log(`12/12 용인1센터 입고예정 중 이미 처리된 건이 ${done}건 있습니다. 두 번 처리하지 않도록 끝냅니다.`);
    return;
  }
  const u = await db.user.findUniqueOrThrow({ where: { loginId: "kim.haneul" } });
  const me = { id: u.id, name: u.name, roles: u.roles, clientId: u.clientId, centerId: u.centerId };
  const plans = await db.inboundPlan.findMany({ where: { centerId: center.id, planDate: DAY, status: "WAITING" }, include: { client: { select: { name: true } } }, orderBy: { id: "asc" } });
  const picked = plans.map((p) => [rand(), p] as const).sort((a, b) => a[0] - b[0]).slice(0, COUNT).map((x) => x[1]);
  const fails: string[] = [];
  const byClient: Record<string, number> = {};
  for (const p of picked) {
    const r = await approvePlan(me, { id: p.id, version: p.version });
    if (!r.ok) fails.push(`${p.planNo}: [${r.code}] ${r.error}`);
    else byClient[p.client.name] = (byClient[p.client.name] ?? 0) + 1;
  }
  console.log(`대상 ${plans.length}건 중 ${picked.length}건 승인 시도 · 성공 ${picked.length - fails.length} · 실패 ${fails.length}`);
  console.log(`화주사별 승인: ${JSON.stringify(byClient)}`);
  console.log(`승인대기로 남긴 건: ${plans.filter((p) => !picked.includes(p)).map((p) => `${p.planNo}(${p.client.name})`).join(", ")}`);
  for (const f of fails) console.log(`  ${f}`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
