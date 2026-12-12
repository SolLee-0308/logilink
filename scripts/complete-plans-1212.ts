/**
 * 12/12 용인1센터 입고예정을 상차·출차·입고검수 확정까지 진행 (시험용 로컬 DB 전용, 2026-12-12 Sol 요청)
 * 실행: npm run check:test -- scripts/complete-plans-1212.ts   ※ 한 번만 실행한다(두 번 실행하면 멈춘다)
 *
 * Sol 결정 (12-12)
 *  - 12/12 입고예정 35건(모두 용인1센터·승인) 중 2건은 무작위로 골라 승인 상태로 남긴다 (ASN이 없는 건 중에서 고름).
 *  - 이솔 계정이 08:25에 만든 상차완료 차량(ASN 1055, 0005·0010·0029 일부 줄)은 이어서 출차·입차·검수 확정한다.
 *    (실행 직전 확인해 보니 08:31 출차·08:39 한소율 검수 확정까지 이미 끝나 있어 건너뛴다.)
 *    세 입고예정(부분입고)에 남은 수량은 새 차량(ASN)을 만들어 마저 처리한다.
 *  - 검수 수량은 모두 상차 수량 그대로(정상) → 입고완료.
 * 방법: 서버 액션이 쓰는 service 함수를 '지금' 시각으로 그대로 호출한다. DB 값을 직접 고치지 않는다.
 * 두 번 쌓이지 않게: ASN 메모 MEMO가 이미 있으면 아무것도 하지 않고 끝낸다.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";
import { db } from "@/server/db";
import type { ActionResult } from "@/server/action-result";
import type { PlanActor } from "@/server/plans/service";
import { createAsn } from "@/server/asn/service";
import { distributedByLine } from "@/server/asn/queries";
import { remainingBase, toLineUnitQty } from "@/domain/asn-rules";
import { addLoadInput, completeLoad, departLoad, startOrderedLoad } from "@/server/loads/service";
import { addRcvInput, confirmRcv, startRcv } from "@/server/rcv/service";
import { todayKst } from "@/lib/format";

const MEMO = "12/12 일괄 입고 처리(시험)";
const DAY = new Date("2026-12-12T00:00:00Z");
const EXISTING_LOAD_ID = 1055;
const KEEP = 2;
const INSPECTORS = ["park.seoyeon", "choi.woojin", "lee.jun"];
const SKIP_LOGIN = new Set(["hf.lee.sol"]);

let seed = 20261212;
const rand = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const randInt = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const DRIVERS = ["김영수", "이정호", "박상민", "최동욱", "정기철", "강민호", "윤재석", "장성훈", "임태준", "한경수", "오세진", "서준혁"];
const HANGUL = ["가", "나", "다", "라", "마", "바", "사", "아", "자", "거", "너", "더", "러", "머", "버", "서", "어", "저"];
const vehicleNo = () => `${randInt(10, 99)}${pick(HANGUL)}${randInt(1000, 9999)}`;

const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};

function must<T>(r: ActionResult<T>, what: string): T {
  if (!r.ok) throw new Error(`${what} 실패: [${r.code}] ${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
  return r.data as T;
}

async function actor(loginId: string): Promise<PlanActor> {
  const u = await db.user.findUniqueOrThrow({ where: { loginId } });
  if (!u.isActive) throw new Error(`${loginId} 계정이 사용 중이 아닙니다.`);
  return { id: u.id, name: u.name, roles: u.roles, clientId: u.clientId, centerId: u.centerId };
}

/** 출차 → 입차 → 상차 수량 그대로 검수 → 확정 */
async function departAndInspect(loader: PlanActor, inspector: PlanActor, loadId: number) {
  must(await departLoad(loader, { loadId }), "출차");
  const rcvId = must(await startRcv(inspector, { loadId }), "입차")!.rcvId!;
  const lines = await db.rcvLine.findMany({ where: { rcvId, mismatch: false }, include: { item: { select: { code: true } } }, orderBy: { id: "asc" } });
  for (const l of lines) must(await addRcvInput(inspector, { rcvId, scan: l.item.code, qty: l.expectBaseQty, kind: "GOOD", deviceId: "PDA-1212", confirm: true }), "검수 입력");
  const last = await db.rcvInput.findFirst({ where: { rcvId }, orderBy: { id: "desc" } });
  return must(await confirmRcv(inspector, { rcvId, lastInputId: last?.id ?? 0 }), "검수 확정")!.rcvNo;
}

async function main() {
  const today = todayKst();
  if (today !== "2026-12-12") throw new Error(`오늘(${today})이 2026-12-12가 아닙니다. 이 스크립트는 12/12 요청분 전용입니다.`);
  const already = await db.asn.count({ where: { memo: MEMO } });
  if (already) {
    say(`이미 이 스크립트가 만든 ASN이 ${already}건 있습니다. 두 번 쌓이지 않도록 아무것도 하지 않고 끝냅니다.`);
    return;
  }

  const center = await db.center.findUniqueOrThrow({ where: { code: "YI1" } });
  const inspectors = await Promise.all(INSPECTORS.map(actor));
  for (const a of inspectors) if (a.centerId !== center.id) throw new Error(`${a.name} 계정이 용인1센터 소속이 아닙니다.`);

  // 화주사별 담당자(ASN 등록)·상차담당(상차·출차)
  const shipperUsers = await db.user.findMany({ where: { isActive: true, clientId: { not: null } }, orderBy: { id: "asc" } });
  const partyOf = new Map<number, { staff: PlanActor; loader: PlanActor }>();
  for (const cid of new Set(shipperUsers.map((u) => u.clientId!))) {
    const us = shipperUsers.filter((u) => u.clientId === cid && !SKIP_LOGIN.has(u.loginId));
    const staff = us.find((u) => u.roles.includes("SHIPPER_STAFF"));
    const loader = us.find((u) => u.roles.includes("SHIPPER_LOADER") && !u.roles.includes("SHIPPER_STAFF")) ?? us.find((u) => u.roles.includes("SHIPPER_LOADER"));
    if (staff && loader) partyOf.set(cid, { staff: await actor(staff.loginId), loader: await actor(loader.loginId) });
  }

  const plans = await db.inboundPlan.findMany({
    where: { planDate: DAY, centerId: center.id, status: { in: ["APPROVED", "PARTIAL"] } },
    include: { client: { select: { name: true } }, lines: { orderBy: { lineNo: "asc" } }, asnLines: { select: { id: true } } },
    orderBy: { id: "asc" },
  });
  const allToday = await db.inboundPlan.count({ where: { planDate: DAY } });
  if (plans.length !== 35 || allToday !== 35) throw new Error(`12/12 입고예정이 예상(용인1센터 승인·부분입고 35건)과 다릅니다: 용인1센터 승인·부분입고 ${plans.length}건 · 전체 ${allToday}건`);

  // 남길 2건: ASN이 없는 건 중 무작위
  const free = plans.filter((p) => p.asnLines.length === 0);
  const keep = free.map((p) => [rand(), p] as const).sort((a, b) => a[0] - b[0]).slice(0, KEEP).map((x) => x[1]);
  const keepIds = new Set(keep.map((p) => p.id));
  say(`남길 입고예정 ${KEEP}건: ${keep.map((p) => `${p.planNo}(${p.client.name})`).join(", ")}`);

  const results: { what: string; client: string; rcvNo?: string; error?: string }[] = [];

  /* 1. 이솔 계정의 상차완료 차량 이어서 처리 */
  {
    const load = await db.load.findUniqueOrThrow({ where: { id: EXISTING_LOAD_ID }, include: { client: { select: { name: true } } } });
    const r = { what: `기존 차량 ${load.loadNo}(${load.vehicleNo})`, client: load.client.name } as (typeof results)[number];
    results.push(r);
    try {
      const done = await db.rcv.findFirst({ where: { loadId: load.id, status: "CONFIRMED" }, select: { rcvNo: true, confirmedBy: true } });
      if (done) r.rcvNo = `(이미 검수 확정됨 ${done.rcvNo} · ${done.confirmedBy} — 건너뜀)`;
      else {
        if (load.status !== "COMPLETED" || load.departedAt) throw new Error(`상태가 예상과 다릅니다(상태 ${load.status}, 출차 ${load.departedAt ? "있음" : "없음"}).`);
        const party = partyOf.get(load.clientId);
        if (!party) throw new Error("화주사 상차담당 계정 없음");
        r.rcvNo = await departAndInspect(party.loader, pick(inspectors), load.id);
      }
    } catch (e) {
      r.error = (e as Error).message;
    }
  }

  /* 2. 나머지 입고예정 — 입고예정 1건 = 차량 1대, 남은 수량 전부 */
  for (const p of plans) {
    if (keepIds.has(p.id)) continue;
    const r = { what: p.planNo, client: p.client.name } as (typeof results)[number];
    results.push(r);
    try {
      const party = partyOf.get(p.clientId);
      if (!party) throw new Error("화주사 담당자·상차담당 계정 없음");
      const fresh = await db.inboundPlanLine.findMany({ where: { planId: p.id }, include: { item: { select: { uoms: { select: { unit: true, qty: true } } } } }, orderBy: { lineNo: "asc" } });
      const dist = await distributedByLine(fresh.map((l) => l.id));
      const lines = fresh
        .map((l) => ({ planLineId: l.id, qty: toLineUnitQty(remainingBase(l, dist.get(l.id) ?? 0), l.item.uoms.find((u) => u.unit === l.unit)?.qty ?? 1) }))
        .filter((l) => l.qty > 0);
      if (!lines.length) {
        r.rcvNo = "(남은 수량 없음)";
        continue;
      }
      const asn = must(
        await createAsn(party.staff, {
          centerId: p.centerId,
          shipDate: today,
          vehicleNo: vehicleNo(),
          driverName: pick(DRIVERS),
          driverTel: `010-${randInt(2000, 9899)}-${randInt(1000, 9999)}`,
          memo: MEMO,
          lines,
        }),
        "ASN 등록",
      )!;
      const load = must(await startOrderedLoad(party.loader, { orderNo: asn.orderNo }), "상차 시작")!;
      const asnLines = await db.asnLine.findMany({ where: { asnId: asn.id }, include: { item: { select: { code: true } } }, orderBy: { lineNo: "asc" } });
      for (const al of asnLines) must(await addLoadInput(party.loader, { loadId: load.loadId, scan: al.item.code, qty: al.baseQty, deviceId: "PDA-1212", confirm: true }), "상차 입력");
      const lastLoad = await db.loadInput.findFirst({ where: { loadId: load.loadId }, orderBy: { id: "desc" } });
      must(await completeLoad(party.loader, { loadId: load.loadId, lastInputId: lastLoad!.id }), "상차완료");
      r.rcvNo = await departAndInspect(party.loader, pick(inspectors), load.loadId);
    } catch (e) {
      r.error = (e as Error).message;
    }
    process.stdout.write(r.error ? "x" : ".");
  }
  console.log("");

  /* 보고 */
  const bad = results.filter((r) => r.error);
  say(`처리 ${results.length}건 · 성공 ${results.length - bad.length} · 실패 ${bad.length}`);
  const after = await db.inboundPlan.groupBy({ by: ["status"], where: { planDate: DAY }, _count: { _all: true } });
  say(`[12/12 입고예정 상태] ${after.map((a) => `${a.status} ${a._count._all}`).join(" · ")}`);
  for (const r of results) say(`  ${r.what} (${r.client}): ${r.error ? `실패 — ${r.error}` : r.rcvNo}`);
  writeFileSync(process.env.FILL_LOG ?? "complete-plans-1212.log", log.join("\n"), "utf8");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
