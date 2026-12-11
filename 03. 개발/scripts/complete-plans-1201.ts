/**
 * 12/01까지의 입고예정을 입고검수 확정까지 진행 (시험용 로컬 DB 전용, 2026-12-01 Sol 요청)
 * 실행: npm run check:test -- scripts/complete-plans-1201.ts
 *
 * 대상 (입고예정일 ≤ 2026-12-01)
 *  1. 승인대기·승인 입고예정 — (3PL 승인) → ASN 등록(입고예정 1건 = 차량 1대, 남은 수량 전부) → 상차·상차완료 → 입차 → 검수 → 확정
 *  2. 부분입고 중 상차완료된 차량이 입차를 기다리는 건 — 그 차량만 입차·검수·확정 (나머지 부분입고 잔량은 그대로 둔다)
 * 검수 수량: 대부분 상차 수량 그대로(정상). 약 12% 차량은 한 품목에서 수량 부족 또는 초과(훼손 반송은 넣지 않음).
 * 방법: 서버 액션이 쓰는 service 함수를 그대로 '지금' 시각으로 호출한다. 시각·번호는 옮기지 않는다.
 * 두 번 쌓이지 않게: ASN 메모 MEMO가 이미 있으면 아무것도 하지 않고 끝낸다.
 */
import "dotenv/config";
import { db } from "@/server/db";
import type { ActionResult } from "@/server/action-result";
import { approvePlan, type PlanActor } from "@/server/plans/service";
import { createAsn } from "@/server/asn/service";
import { addLoadInput, completeLoad, startOrderedLoad } from "@/server/loads/service";
import { addRcvInput, confirmRcv, setRcvZero, startRcv } from "@/server/rcv/service";
import { todayKst } from "@/lib/format";

const MEMO = "12/01 일괄 입고 처리(시험)";
const CUTOFF = new Date("2026-12-01T00:00:00Z");

let seed = 20261201;
const rand = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const randInt = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];

function must<T>(r: ActionResult<T>, what: string): T {
  if (!r.ok) throw new Error(`${what} 실패: [${r.code}] ${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
  return r.data as T;
}

async function actor(loginId: string): Promise<PlanActor> {
  const u = await db.user.findUniqueOrThrow({ where: { loginId } });
  if (!u.isActive) throw new Error(`${loginId} 계정이 사용 중이 아닙니다.`);
  return { id: u.id, name: u.name, roles: u.roles, clientId: u.clientId, centerId: u.centerId };
}

// 센터별 3PL 승인자·검수자 (센터 소속 계정)
const CENTER_STAFF: Record<string, { approver: string; inspectors: string[] }> = {
  YI1: { approver: "kim.haneul", inspectors: ["park.seoyeon", "choi.woojin", "lee.jun"] },
  IC2: { approver: "jung.minseo", inspectors: ["jung.minseo"] },
  INC3: { approver: "kim.seojin", inspectors: ["kim.seojin"] },
};
// 이 스크립트로 처리하지 않는 계정 (선생님 안내용)
const SKIP_LOGIN = new Set(["hf.lee.sol"]);

const DRIVERS = ["김영수", "이정호", "박상민", "최동욱", "정기철", "강민호", "윤재석", "장성훈", "임태준", "한경수", "오세진", "서준혁"];
const HANGUL = ["가", "나", "다", "라", "마", "바", "사", "아", "자", "거", "너", "더", "러", "머", "버", "서", "어", "저"];
const vehicle = () => `${randInt(10, 99)}${pick(HANGUL)}${randInt(1000, 9999)}`;

type Diff = "none" | "short" | "over";
interface Result {
  planNo: string;
  center: string;
  client: string;
  from: string;
  vehicleNo: string;
  diff: Diff;
  status?: string;
  error?: string;
}

/** 검수 — 상차 수량 그대로, 차이 차량은 한 품목만 부족·초과 */
async function inspect(inspector: PlanActor, loadId: number, diff: Diff): Promise<string> {
  const rcv = must(await startRcv(inspector, { loadId }), "입차")!;
  const rcvId = rcv.rcvId!;
  const lines = await db.rcvLine.findMany({ where: { rcvId, mismatch: false }, include: { item: { select: { code: true } } }, orderBy: { id: "asc" } });
  const diffIdx = diff === "none" ? -1 : randInt(0, lines.length - 1);
  for (const [i, l] of lines.entries()) {
    let qty = l.expectBaseQty;
    if (i === diffIdx) {
      const k = Math.max(1, Math.round(l.expectBaseQty * (0.02 + rand() * 0.06)));
      qty = diff === "short" ? Math.max(l.expectBaseQty - k, 0) : l.expectBaseQty + k;
    }
    if (qty <= 0) {
      must(await setRcvZero(inspector, { rcvId, itemId: l.itemId, on: true }), "0 확인");
      continue;
    }
    // 품목코드로 입력 → 기준 단위·환산 1
    must(await addRcvInput(inspector, { rcvId, scan: l.item.code, qty, kind: "GOOD", deviceId: "PDA-1201", confirm: true }), "검수 입력");
  }
  const last = await db.rcvInput.findFirst({ where: { rcvId }, orderBy: { id: "desc" } });
  const done = must(await confirmRcv(inspector, { rcvId, lastInputId: last?.id ?? 0 }), "검수 확정")!;
  return done.rcvNo;
}

async function main() {
  const today = todayKst();
  if (today !== "2026-12-01") throw new Error(`오늘(${today})이 2026-12-01이 아닙니다. 이 스크립트는 12/01 요청분 전용입니다.`);
  const already = await db.asn.count({ where: { memo: MEMO } });
  if (already) {
    console.log(`이미 이 스크립트가 만든 ASN이 ${already}건 있습니다. 두 번 쌓이지 않도록 아무것도 하지 않고 끝냅니다.`);
    return;
  }

  // 센터별 계정
  const centers = await db.center.findMany({ where: { code: { in: Object.keys(CENTER_STAFF) } } });
  const staffOf = new Map<number, { code: string; approver: PlanActor; inspectors: PlanActor[] }>();
  for (const c of centers) {
    const s = CENTER_STAFF[c.code];
    const approver = await actor(s.approver);
    const inspectors = await Promise.all(s.inspectors.map(actor));
    for (const a of [approver, ...inspectors]) if (a.centerId && a.centerId !== c.id) throw new Error(`${a.name} 계정이 ${c.name} 소속이 아닙니다.`);
    staffOf.set(c.id, { code: c.code, approver, inspectors });
  }

  // 화주사별 담당자(ASN 등록)·상차담당
  const shipperUsers = await db.user.findMany({ where: { isActive: true, clientId: { not: null } }, orderBy: { id: "asc" } });
  const partyOf = new Map<number, { staff: PlanActor; loader: PlanActor }>();
  for (const cid of new Set(shipperUsers.map((u) => u.clientId!))) {
    const us = shipperUsers.filter((u) => u.clientId === cid && !SKIP_LOGIN.has(u.loginId));
    const staff = us.find((u) => u.roles.includes("SHIPPER_STAFF"));
    const loader = us.find((u) => u.roles.includes("SHIPPER_LOADER") && !u.roles.includes("SHIPPER_STAFF")) ?? us.find((u) => u.roles.includes("SHIPPER_LOADER"));
    if (staff && loader) partyOf.set(cid, { staff: await actor(staff.loginId), loader: await actor(loader.loginId) });
  }

  const results: Result[] = [];

  /* 1. 승인대기·승인 입고예정 */
  const plans = await db.inboundPlan.findMany({
    where: { planDate: { lte: CUTOFF }, status: { in: ["WAITING", "APPROVED"] } },
    include: { client: { select: { name: true } }, center: { select: { code: true } }, lines: { orderBy: { lineNo: "asc" } } },
    orderBy: [{ planDate: "asc" }, { id: "asc" }],
  });
  console.log(`대상 입고예정 ${plans.length}건 (승인대기 ${plans.filter((p) => p.status === "WAITING").length} · 승인 ${plans.filter((p) => p.status === "APPROVED").length})`);
  for (const p of plans) {
    const diff: Diff = rand() < 0.12 ? (rand() < 0.6 ? "short" : "over") : "none";
    const r: Result = { planNo: p.planNo, center: p.center.code, client: p.client.name, from: p.status, vehicleNo: vehicle(), diff };
    results.push(r);
    try {
      const cs = staffOf.get(p.centerId);
      const party = partyOf.get(p.clientId);
      if (!cs) throw new Error(`센터(${p.center.code}) 계정 설정 없음`);
      if (!party) throw new Error(`화주사(${p.client.name}) 담당자·상차담당 계정 없음`);
      if (p.status === "WAITING") must(await approvePlan(cs.approver, { id: p.id, version: p.version }), "승인");
      const asn = must(
        await createAsn(party.staff, {
          centerId: p.centerId,
          shipDate: today,
          vehicleNo: r.vehicleNo,
          driverName: pick(DRIVERS),
          driverTel: `010-${randInt(2000, 9899)}-${randInt(1000, 9999)}`,
          memo: MEMO,
          lines: p.lines.map((l) => ({ planLineId: l.id, qty: l.qty })),
        }),
        "ASN 등록",
      )!;
      const load = must(await startOrderedLoad(party.loader, { orderNo: asn.orderNo }), "상차 시작")!;
      const asnLines = await db.asnLine.findMany({ where: { asnId: asn.id }, include: { item: { select: { code: true } } }, orderBy: { lineNo: "asc" } });
      for (const al of asnLines)
        must(await addLoadInput(party.loader, { loadId: load.loadId, scan: al.item.code, qty: al.baseQty, deviceId: "PDA-1201", confirm: true }), "상차 입력");
      const lastLoad = await db.loadInput.findFirst({ where: { loadId: load.loadId }, orderBy: { id: "desc" } });
      must(await completeLoad(party.loader, { loadId: load.loadId, lastInputId: lastLoad!.id }), "상차완료");
      await inspect(pick(cs.inspectors), load.loadId, diff);
      r.status = (await db.inboundPlan.findUniqueOrThrow({ where: { id: p.id }, select: { status: true } })).status;
    } catch (e) {
      r.error = (e as Error).message;
    }
    process.stdout.write(r.error ? "x" : ".");
  }
  console.log("");

  /* 2. 부분입고 — 상차완료 차량이 입차·검수를 기다리는 건 */
  const waitingLoads = await db.load.findMany({
    where: {
      status: "COMPLETED",
      rcvs: { none: { status: { in: ["WORKING", "CONFIRMED"] } } },
      asn: { status: "LOADED", lines: { some: { plan: { planDate: { lte: CUTOFF }, status: "PARTIAL" } } } },
    },
    include: { client: { select: { name: true } }, center: { select: { code: true } }, asn: { select: { lines: { select: { plan: { select: { planNo: true, id: true } } } } } } },
  });
  for (const l of waitingLoads) {
    const planIds = [...new Set(l.asn!.lines.map((x) => x.plan.id))];
    const r: Result = { planNo: [...new Set(l.asn!.lines.map((x) => x.plan.planNo))].join(", "), center: l.center.code, client: l.client.name, from: `PARTIAL(차량 ${l.loadNo})`, vehicleNo: l.vehicleNo, diff: "none" };
    results.push(r);
    try {
      const cs = staffOf.get(l.centerId);
      if (!cs) throw new Error(`센터(${l.center.code}) 계정 설정 없음`);
      await inspect(pick(cs.inspectors), l.id, "none");
      const st = await db.inboundPlan.findMany({ where: { id: { in: planIds } }, select: { status: true } });
      r.status = st.map((s) => s.status).join(", ");
    } catch (e) {
      r.error = (e as Error).message;
    }
  }

  /* 보고 */
  const ok = results.filter((r) => !r.error);
  const bad = results.filter((r) => r.error);
  console.log(`\n처리 ${results.length}건 · 성공 ${ok.length} · 실패 ${bad.length}`);
  const tally = new Map<string, number>();
  for (const r of ok) tally.set(`${r.diff} → ${r.status}`, (tally.get(`${r.diff} → ${r.status}`) ?? 0) + 1);
  console.log("[검수 차이 → 입고예정 상태]");
  for (const [k, n] of tally) console.log(`  ${k}: ${n}`);
  const byCenter = new Map<string, number>();
  for (const r of ok) byCenter.set(r.center, (byCenter.get(r.center) ?? 0) + 1);
  console.log("[센터별 성공]", Object.fromEntries(byCenter));
  if (bad.length) {
    console.log("[실패]");
    for (const r of bad) console.log(`  ${r.planNo} (${r.center} · ${r.client} · ${r.from}): ${r.error}`);
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
