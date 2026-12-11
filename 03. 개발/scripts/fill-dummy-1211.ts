/**
 * 12/02~12/11 시험 데이터 채우기 + 미처리 일마감·잔량 종결 (시험용 로컬 DB 전용, 2026-12-11 Sol 요청)
 * 실행: npm run check:test -- scripts/fill-dummy-1211.ts   ※ 한 번만 실행한다(두 번 실행하면 멈춘다)
 *
 * 기준: 11/19~11/27·12/01 평균 — 입고예정 하루 약 37건(센터 비중 YI1 42 · IC2 37 · INC3 21%), 품목 줄 3~7개,
 *       대부분 입고완료, 일부 검수 부족·훼손·덜 실은 차량 → 부분입고 → 잔량 종결(C01), 소수 미승인 → 일마감 기한경과 취소.
 *
 * 순서 (날짜순으로 진행해 일마감 대상이 맞게 잡히게)
 *  0. 11/19~12/01 일마감이 없는 센터·업무일 — 그날 일마감 시각으로 일마감
 *  1. 12/02 오전 — 12/01까지의 부분입고 잔량 종결
 *  2. 12/02~12/11 날마다 — 입고예정 등록·승인(12/04~12/11분, 1~3일 전 등록) → 그날 입고예정 차량 ASN·상차·출차·입차·검수 확정
 *     → 부분입고 잔량 종결 → 센터별 일마감 (12/02 승인 64건·12/03 승인대기 78건도 같은 흐름으로 처리)
 *  3. 12/11(오늘)은 일마감하지 않고 일부 차량을 상차·오는 중·입차·검수 중으로 남긴다.
 * 방법: 프로세스 시계(Date)를 그 날짜·시각으로 맞춘 뒤 서버 액션이 쓰는 service 함수를 그대로 호출한다
 *       → 저장 시각·문서번호·업무일이 모두 그 날짜로 남는다. DB 값을 직접 고치지 않는다.
 * 두 번 쌓이지 않게: 입고예정 메모 MEMO가 이미 있으면 아무것도 하지 않고 끝낸다.
 */
import "dotenv/config";
import { writeFileSync } from "node:fs";

/* ───────── 가짜 시계 ───────── */
const RealDate = Date;
let clockBase = RealDate.now();
let clockSetAt = RealDate.now();
const fakeNow = () => clockBase + (RealDate.now() - clockSetAt);
class FakeDate extends RealDate {
  constructor(...a: unknown[]) {
    if (a.length === 0) super(fakeNow());
    else super(...(a as [string]));
  }
  static now() {
    return fakeNow();
  }
}
(globalThis as { Date: DateConstructor }).Date = FakeDate as unknown as DateConstructor;
const setClock = (t: Date) => {
  clockBase = t.getTime();
  clockSetAt = RealDate.now();
};

/* ───────── 유틸 ───────── */
const MEMO = "12/11 시험 데이터(평균 기준)";
const MIN = 60_000;
const KST = 9 * 60 * MIN;
const kst = (ymd: string, h: number, m = 0) => new RealDate(RealDate.parse(`${ymd}T00:00:00Z`) - KST + (h * 60 + m) * MIN);
const kstHm = (ymd: string, hhmm: string) => kst(ymd, Number(hhmm.slice(0, 2)), Number(hhmm.slice(3, 5)));
const addDays = (ymd: string, n: number) => new RealDate(RealDate.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const plus = (d: Date, min: number) => new RealDate(d.getTime() + min * MIN);
const hhmm = (d: Date) => new RealDate(d.getTime() + KST).toISOString().slice(5, 16).replace("T", " ");

let seed = 20261211;
const rand = () => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
};
const randInt = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));
const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const shuffle = <T>(xs: T[]) => xs.map((x) => [rand(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
const DRIVERS = ["김영수", "이정호", "박상민", "최동욱", "정기철", "강민호", "윤재석", "장성훈", "임태준", "한경수", "오세진", "서준혁"];
const HANGUL = ["가", "나", "다", "라", "마", "바", "사", "아", "자", "거", "너", "더", "러", "머", "버", "서", "어", "저"];
const vehicleNo = () => `${randInt(10, 99)}${pick(HANGUL)}${randInt(1000, 9999)}`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1, 0xff, 0xd9]).toString("base64");

const CENTER_STAFF: Record<string, { approver: string; inspectors: string[]; weight: number }> = {
  YI1: { approver: "kim.haneul", inspectors: ["park.seoyeon", "choi.woojin", "lee.jun"], weight: 42 },
  IC2: { approver: "jung.minseo", inspectors: ["jung.minseo"], weight: 37 },
  INC3: { approver: "kim.seojin", inspectors: ["kim.seojin"], weight: 21 },
};
const SKIP_LOGIN = new Set(["hf.lee.sol"]); // 선생님 안내용 계정은 쓰지 않는다
const FIRST_DAY = "2026-12-02";
const NEW_FROM = "2026-12-04";
const TODAY = "2026-12-11";
const RETRO_FROM = "2026-11-19";

type Stage = "none" | "asn" | "loading" | "loaded" | "departed" | "arrived" | "inspecting" | "confirmed";
type Diff = "none" | "short" | "damaged";
const log: string[] = [];
const say = (s: string) => {
  log.push(s);
  console.log(s);
};
const fails: string[] = [];

async function main() {
  const { db } = await import("@/server/db");
  const { approvePlan, rejectPlan, savePlan, closeRemainPlans, runDailyClose } = await import("@/server/plans/service");
  const { dailyTargets } = await import("@/server/plans/closing");
  const { createAsn } = await import("@/server/asn/service");
  const { addLoadInput, completeLoad, departLoad, startOrderedLoad } = await import("@/server/loads/service");
  const { addRcvImage, addRcvInput, confirmRcv, startRcv } = await import("@/server/rcv/service");
  const { minExpiryDays } = await import("@/server/plans/entry");
  type Actor = { id: number; name: string; roles: string[]; clientId: number | null; centerId: number | null };
  type R<T> = { ok: true; data?: T } | { ok: false; code: string; error: string; fieldErrors?: unknown };

  const must = <T>(r: R<T>, what: string): T => {
    if (!r.ok) throw new Error(`${what} 실패: [${r.code}] ${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
    return r.data as T;
  };
  const actor = async (loginId: string): Promise<Actor> => {
    const u = await db.user.findUniqueOrThrow({ where: { loginId } });
    if (!u.isActive) throw new Error(`${loginId} 계정이 사용 중이 아닙니다.`);
    return { id: u.id, name: u.name, roles: u.roles, clientId: u.clientId, centerId: u.centerId };
  };

  const realToday = new RealDate(RealDate.now() + KST).toISOString().slice(0, 10);
  if (realToday !== TODAY) throw new Error(`오늘(${realToday})이 ${TODAY}이 아닙니다. 이 스크립트는 12/11 요청분 전용입니다.`);
  const already = await db.inboundPlan.count({ where: { memo: MEMO } });
  if (already) {
    say(`이미 이 스크립트가 만든 입고예정이 ${already}건 있습니다. 두 번 쌓이지 않도록 아무것도 하지 않고 끝냅니다.`);
    return;
  }
  const realNow = new RealDate();

  /* ───────── 준비: 센터·계정·화주사·품목 ───────── */
  const centers = await db.center.findMany({ where: { code: { in: Object.keys(CENTER_STAFF) } }, orderBy: { id: "asc" } });
  type CenterCtx = { id: number; code: string; closeTime: string; row: (typeof centers)[number]; approver: Actor; inspectors: Actor[]; weight: number };
  const C: CenterCtx[] = [];
  for (const c of centers) {
    const s = CENTER_STAFF[c.code];
    const approver = await actor(s.approver);
    const inspectors = await Promise.all(s.inspectors.map(actor));
    for (const a of [approver, ...inspectors]) if (a.centerId && a.centerId !== c.id) throw new Error(`${a.name} 계정이 ${c.name} 소속이 아닙니다.`);
    if (!approver.roles.some((r) => r === "TPL_ADMIN" || r === "TPL_OPERATOR")) throw new Error(`${approver.name} 계정에 일마감 권한이 없습니다.`);
    C.push({ id: c.id, code: c.code, closeTime: c.dailyCloseTime, row: c, approver, inspectors, weight: s.weight });
  }
  const centerById = new Map(C.map((c) => [c.id, c]));

  type ItemRow = { id: number; code: string; unit: "EA" | "BOX" | "PLT"; expiryManaged: boolean; lotManaged: boolean };
  type Party = { clientId: number; clientName: string; staff: Actor; loader: Actor; items: ItemRow[]; centers: string[] };
  const shipperUsers = await db.user.findMany({ where: { isActive: true, clientId: { not: null } }, orderBy: { id: "asc" } });
  const parties: Party[] = [];
  for (const cid of new Set(shipperUsers.map((u) => u.clientId!))) {
    const us = shipperUsers.filter((u) => u.clientId === cid && !SKIP_LOGIN.has(u.loginId));
    const staff = us.find((u) => u.roles.includes("SHIPPER_STAFF"));
    const loader = us.find((u) => u.roles.includes("SHIPPER_LOADER") && !u.roles.includes("SHIPPER_STAFF")) ?? us.find((u) => u.roles.includes("SHIPPER_LOADER"));
    if (!staff || !loader) continue;
    const client = await db.client.findUniqueOrThrow({ where: { id: cid }, include: { centers: true } });
    const items = await db.item.findMany({ where: { clientId: cid, isActive: true }, include: { uoms: true }, orderBy: { id: "asc" } });
    const rows = items.filter((i) => i.uoms.some((u) => u.unit === i.baseUnit)).map((i) => ({ id: i.id, code: i.code, unit: i.baseUnit, expiryManaged: i.expiryManaged, lotManaged: i.lotManaged }));
    if (rows.length < 3) continue;
    parties.push({ clientId: cid, clientName: client.name, staff: await actor(staff.loginId), loader: await actor(loader.loginId), items: rows, centers: client.centers.map((x) => x.centerCode) });
  }
  for (const c of C) if (!parties.some((p) => p.centers.includes(c.code))) throw new Error(`${c.code}을(를) 쓰는 화주사가 없습니다.`);
  say(`화주사 ${parties.length}곳: ${parties.map((p) => `${p.clientName}(${p.centers.join("·")})`).join(", ")}`);
  const partyByClient = new Map(parties.map((p) => [p.clientId, p]));
  const minDays = await minExpiryDays();

  /* ───────── 일마감 ───────── */
  const closeLog: { center: string; day: string; rcv: number; expire: number; depart: number }[] = [];
  async function dailyClose(c: CenterCtx, day: string) {
    const exists = await db.dailyClose.findUnique({ where: { centerId_businessDate: { centerId: c.id, businessDate: new RealDate(`${day}T00:00:00Z`) } } });
    if (exists) return;
    setClock(kstHm(day, c.closeTime));
    const center = await db.center.findUniqueOrThrow({ where: { id: c.id } });
    const t = await dailyTargets(db, center, new Date());
    if (t.today !== day) throw new Error(`일마감 업무일 계산이 ${t.today}로 나옵니다(기대 ${day}).`);
    const r = await runDailyClose(c.approver, { centerId: c.id, businessDate: day, rcvIds: t.rcvs.map((x) => x.id), expireIds: t.expire.map((x) => x.id), departIds: t.departs.map((x) => x.id) });
    if (!r.ok) {
      fails.push(`일마감 ${c.code} ${day}: [${r.code}] ${r.error}`);
      return;
    }
    closeLog.push({ center: c.code, day, rcv: t.rcvs.length, expire: t.expire.length, depart: t.departs.length });
  }

  /* ───────── 잔량 종결 ───────── */
  let remainClosed = 0;
  async function remainClose(planIds: number[], at: Date) {
    if (!planIds.length) return;
    setClock(at);
    const plans = await db.inboundPlan.findMany({ where: { id: { in: planIds }, status: { in: ["APPROVED", "PARTIAL"] } }, select: { id: true, version: true, centerId: true, planNo: true } });
    for (const c of C) {
      const mine = plans.filter((p) => p.centerId === c.id);
      for (let i = 0; i < mine.length; i += 50) {
        const chunk = mine.slice(i, i + 50);
        const r = await closeRemainPlans(c.approver, { items: chunk.map((p) => ({ id: p.id, version: p.version })), reasonCode: "C01" });
        if (!r.ok) fails.push(`잔량 종결 ${c.code} ${chunk.map((p) => p.planNo).join(",")}: [${r.code}] ${r.error}`);
        else remainClosed += chunk.length;
      }
    }
  }

  /* ───────── 차량 한 대: 정한 단계까지 (시각을 단계마다 맞춘다) ───────── */
  const stageCount = new Map<string, number>();
  async function runVehicle(planId: number, day: string, t0: Date, stage: Stage, diff: Diff, shortShip: boolean) {
    const plan = await db.inboundPlan.findUniqueOrThrow({ where: { id: planId }, include: { lines: { orderBy: { lineNo: "asc" } } } });
    const c = centerById.get(plan.centerId)!;
    const party = partyByClient.get(plan.clientId);
    if (!party) throw new Error(`화주사(id ${plan.clientId}) 담당자·상차담당 계정 없음`);
    const inspector = pick(c.inspectors);
    const shortIdx = shortShip ? randInt(0, plan.lines.length - 1) : -1;
    const remainOf = (l: (typeof plan.lines)[number]) => l.qty;
    // ASN 등록 (출고일 = 그날)
    let t = plus(t0, -randInt(40, 120));
    if (t < kst(day, 6, 10)) t = kst(day, 6, randInt(10, 40));
    setClock(t);
    const asn = must(
      await createAsn(party.staff, {
        centerId: plan.centerId,
        shipDate: day,
        vehicleNo: vehicleNo(),
        driverName: pick(DRIVERS),
        driverTel: `010-${randInt(2000, 9899)}-${randInt(1000, 9999)}`,
        memo: MEMO,
        lines: plan.lines.map((l, i) => ({ planLineId: l.id, qty: i === shortIdx ? Math.max(1, Math.round(remainOf(l) * (0.6 + rand() * 0.3))) : remainOf(l) })),
      }),
      "ASN 등록",
    )!;
    if (stage === "asn") return;
    // 상차
    t = t0;
    setClock(t);
    const load = must(await startOrderedLoad(party.loader, { orderNo: asn.orderNo }), "상차 시작")!;
    const asnLines = await db.asnLine.findMany({ where: { asnId: asn.id }, include: { item: { select: { code: true } } }, orderBy: { lineNo: "asc" } });
    const toLoad = stage === "loading" ? asnLines.slice(0, Math.max(1, Math.floor(asnLines.length / 2))) : asnLines;
    for (const al of toLoad) {
      t = plus(t, randInt(2, 4));
      setClock(t);
      must(await addLoadInput(party.loader, { loadId: load.loadId, scan: al.item.code, qty: al.baseQty, deviceId: "PDA-1211", confirm: true }), "상차 입력");
    }
    if (stage === "loading") return;
    const lastLoad = await db.loadInput.findFirst({ where: { loadId: load.loadId }, orderBy: { id: "desc" } });
    t = plus(t, randInt(2, 5));
    setClock(t);
    must(await completeLoad(party.loader, { loadId: load.loadId, lastInputId: lastLoad!.id }), "상차완료");
    if (stage === "loaded") return;
    if (stage === "departed" || rand() < 0.7) {
      t = plus(t, randInt(5, 15));
      setClock(t);
      must(await departLoad(party.loader, { loadId: load.loadId }), "출차");
    }
    if (stage === "departed") return;
    // 입차 → 검수
    t = plus(t, randInt(40, 110));
    setClock(t);
    const rcv = must(await startRcv(inspector, { loadId: load.loadId }), "입차")!;
    const rcvId = rcv.rcvId!;
    if (stage === "arrived") return;
    t = plus(t, randInt(3, 8));
    const lines = await db.rcvLine.findMany({ where: { rcvId, mismatch: false }, include: { item: { select: { code: true } } }, orderBy: { id: "asc" } });
    const diffIdx = diff === "none" ? -1 : randInt(0, lines.length - 1);
    const toCheck = stage === "inspecting" ? lines.slice(0, Math.max(1, lines.length - 2)) : lines;
    for (const [i, l] of toCheck.entries()) {
      let good = l.expectBaseQty;
      let damaged = 0;
      if (i === diffIdx && l.expectBaseQty > 1) {
        const k = Math.max(1, Math.min(l.expectBaseQty - 1, Math.round(l.expectBaseQty * (0.02 + rand() * 0.06))));
        good -= k;
        if (diff === "damaged") damaged = k;
      }
      t = plus(t, randInt(2, 4));
      setClock(t);
      must(await addRcvInput(inspector, { rcvId, scan: l.item.code, qty: good, kind: "GOOD", deviceId: "PDA-1211", confirm: true }), "검수 입력");
      if (damaged) {
        t = plus(t, 1);
        setClock(t);
        must(await addRcvInput(inspector, { rcvId, scan: l.item.code, qty: damaged, kind: "DAMAGED", deviceId: "PDA-1211", confirm: true }), "훼손 입력");
        must(await addRcvImage(inspector, { rcvId, itemId: l.itemId, mime: "image/jpeg", base64: JPEG }), "훼손 사진");
      }
    }
    if (stage === "inspecting") return;
    const last = await db.rcvInput.findFirst({ where: { rcvId }, orderBy: { id: "desc" } });
    t = plus(t, randInt(3, 10));
    setClock(t);
    must(await confirmRcv(inspector, { rcvId, lastInputId: last?.id ?? 0 }), "검수 확정");
  }

  /* ───────── 0. 11/19~12/01 빠진 일마감 ───────── */
  for (let d = RETRO_FROM; d < FIRST_DAY; d = addDays(d, 1)) for (const c of C) await dailyClose(c, d);
  say(`[0] 11/19~12/01 빠진 일마감 ${closeLog.length}건 처리`);

  /* ───────── 1. 12/01까지 부분입고 잔량 종결 (12/02 10:00) ───────── */
  const oldPartial = await db.inboundPlan.findMany({ where: { status: "PARTIAL", planDate: { lt: new RealDate(`${FIRST_DAY}T00:00:00Z`) } }, select: { id: true } });
  await remainClose(oldPartial.map((p) => p.id), kst(FIRST_DAY, 10, 0));
  say(`[1] 12/01까지 부분입고 ${oldPartial.length}건 잔량 종결 시도 → 누적 종결 ${remainClosed}`);

  /* ───────── 2. 새 입고예정 계획 (12/04~12/11) ───────── */
  type NewPlan = { party: Party; center: CenterCtx; planDate: string; createDay: string; fate: "approve" | "wait" | "reject" };
  const newPlans: NewPlan[] = [];
  for (let d = NEW_FROM; d <= TODAY; d = addDays(d, 1)) {
    const n = randInt(31, 43); // 평균 약 37
    for (let i = 0; i < n; i++) {
      const total = C.reduce((s, c) => s + c.weight, 0);
      let r = rand() * total;
      const center = C.find((c) => (r -= c.weight) < 0) ?? C[0];
      const party = pick(parties.filter((p) => p.centers.includes(center.code)));
      let createDay = addDays(d, -randInt(1, 3));
      if (createDay < FIRST_DAY) createDay = FIRST_DAY;
      const x = rand();
      // 미승인(기한경과 취소 대상)은 일마감이 도는 날짜(12/09 이전)에만, 반려는 드물게
      const fate: NewPlan["fate"] = d <= "2026-12-09" && x < 0.03 ? "wait" : x > 0.995 ? "reject" : "approve";
      newPlans.push({ party, center, planDate: d, createDay, fate });
    }
  }
  say(`[2] 새 입고예정 ${newPlans.length}건 계획 (${NEW_FROM}~${TODAY})`);

  const report: { day: string; plans: number; vehicles: number; ok: number; short: number; damaged: number; shortShip: number; closed: number }[] = [];
  let made = 0;

  for (let day = FIRST_DAY; day <= TODAY; day = addDays(day, 1)) {
    const row = { day, plans: 0, vehicles: 0, ok: 0, short: 0, damaged: 0, shortShip: 0, closed: 0 };
    /* 2-a 입고예정 등록 (09:00~15:00) · 승인·반려 (13:00~17:30) */
    const todays = newPlans.filter((p) => p.createDay === day);
    const saveTimes = todays.map(() => kst(day, 9, randInt(0, 360))).sort((a, b) => a.getTime() - b.getTime());
    const created: { id: number; version: number; np: NewPlan; savedAt: Date }[] = [];
    for (const [i, np] of todays.entries()) {
      setClock(saveTimes[i]);
      const items = shuffle(np.party.items).slice(0, randInt(3, Math.min(7, np.party.items.length)));
      const expiry = addDays(np.planDate, minDays + randInt(30, 150));
      const r = await savePlan(np.party.staff, {
        centerId: np.center.id,
        planDate: np.planDate,
        memo: MEMO,
        lines: items.map((it) => ({
          itemId: it.id,
          unit: it.unit,
          qty: it.unit === "EA" ? randInt(6, 30) * 10 : randInt(8, 60),
          expiryDate: it.expiryManaged ? expiry : null,
          lotNo: it.lotManaged ? `LT${np.planDate.replaceAll("-", "").slice(2)}${randInt(10, 99)}` : null,
        })),
      } as Parameters<typeof savePlan>[1]);
      if (!r.ok) {
        fails.push(`입고예정 저장 ${np.planDate} ${np.party.clientName}: [${r.code}] ${r.error} ${JSON.stringify(r.fieldErrors ?? {})}`);
        continue;
      }
      created.push({ id: r.data!.id, version: 1, np, savedAt: saveTimes[i] });
      made++;
    }
    row.plans = created.length;
    for (const cp of created) {
      if (cp.np.fate === "wait") continue;
      const at = plus(cp.savedAt, randInt(30, 150));
      setClock(at < kst(day, 17, 30) ? at : kst(day, 17, randInt(30, 50)));
      const r =
        cp.np.fate === "reject"
          ? await rejectPlan(cp.np.center.approver, { id: cp.id, version: cp.version, reasonCode: "R02", reasonText: "품목별 수량을 화주사 발주서와 다시 맞춰 주세요." })
          : await approvePlan(cp.np.center.approver, { id: cp.id, version: cp.version });
      if (!r.ok) fails.push(`승인·반려 ${cp.id}: [${r.code}] ${r.error}`);
    }
    /* 12/02: 기존 12/03 승인대기 건 승인 (14:00~17:00) */
    if (day === FIRST_DAY) {
      const waiting = await db.inboundPlan.findMany({ where: { planDate: new RealDate("2026-12-03T00:00:00Z"), status: "WAITING" }, orderBy: { id: "asc" } });
      for (const p of waiting) {
        setClock(kst(day, 14, randInt(0, 180)));
        const r = await approvePlan(centerById.get(p.centerId)!.approver, { id: p.id, version: p.version });
        if (!r.ok) fails.push(`12/03 승인 ${p.planNo}: [${r.code}] ${r.error}`);
      }
      say(`[2] 12/03 승인대기 ${waiting.length}건 승인 처리`);
    }

    /* 2-b 그날 입고예정 차량 */
    const due = await db.inboundPlan.findMany({ where: { planDate: new RealDate(`${day}T00:00:00Z`), status: "APPROVED" }, orderBy: { id: "asc" }, select: { id: true } });
    const isToday = day === TODAY;
    const order = shuffle(due.map((p) => p.id));
    const n = order.length;
    // 오늘 단계 비중: 확정 60 · 검수 중 5 · 입차 5 · 오는 중 8 · 상차완료 3 · 상차 중 3 · ASN만 6 · 미출고 10
    const todayStages: [Stage, number][] = [["confirmed", 0.6], ["inspecting", 0.05], ["arrived", 0.05], ["departed", 0.08], ["loaded", 0.03], ["loading", 0.03], ["asn", 0.06], ["none", 0.1]];
    const stages: Stage[] = [];
    if (isToday) {
      for (const [s, w] of todayStages) for (let k = 0; k < Math.round(n * w); k++) stages.push(s);
      while (stages.length < n) stages.push("confirmed");
      stages.length = n;
    } else stages.push(...Array(n).fill("confirmed"));
    // 시작 시각: 확정 차량은 07:00~13:30, 오늘 진행 중 차량은 늦게 출발한 것으로
    const partialToClose: number[] = [];
    for (const [i, planId] of order.entries()) {
      const stage = stages[i];
      if (stage === "none") continue;
      const late = isToday && stage !== "confirmed";
      const t0 = late ? kst(day, 14, randInt(0, 150)) : kst(day, 7, randInt(0, 390));
      const x = rand();
      const diff: Diff = x < 0.1 ? "short" : x < 0.13 ? "damaged" : "none";
      const shortShip = rand() < 0.06;
      row.vehicles++;
      try {
        await runVehicle(planId, day, t0, stage, diff, shortShip);
        row.ok++;
        if (isToday) stageCount.set(stage, (stageCount.get(stage) ?? 0) + 1);
        if (stage === "confirmed") {
          if (diff === "short") row.short++;
          if (diff === "damaged") row.damaged++;
          if (shortShip) row.shortShip++;
          const st = await db.inboundPlan.findUniqueOrThrow({ where: { id: planId }, select: { status: true } });
          if (st.status === "PARTIAL") partialToClose.push(planId);
        }
      } catch (e) {
        fails.push(`차량 ${day} plan#${planId} (${stage}): ${(e as Error).message}`);
      }
    }
    /* 2-c 잔량 종결 (16:45) · 일마감 (센터 마감 시각) — 오늘은 하지 않는다 */
    if (!isToday) {
      const before = remainClosed;
      await remainClose(partialToClose, kst(day, 16, 45));
      row.closed = remainClosed - before;
      for (const c of C) await dailyClose(c, day);
    }
    report.push(row);
    say(`  ${day}: 새 입고예정 ${row.plans} · 차량 ${row.ok}/${row.vehicles} (부족 ${row.short} · 훼손 ${row.damaged} · 덜 실음 ${row.shortShip}) · 잔량 종결 ${row.closed} · 실패 누적 ${fails.length}`);
  }
  setClock(realNow);

  /* ───────── 보고 ───────── */
  say(`\n입고예정 새로 ${made}건 · 잔량 종결 ${remainClosed}건 · 일마감 ${closeLog.length}건 · 실패 ${fails.length}건`);
  say(`[오늘 단계] ${JSON.stringify(Object.fromEntries(stageCount))}`);
  say("[일마감]");
  for (const x of closeLog) say(`  ${x.day} ${x.center}: 실적 ${x.rcv} · 기한경과 ${x.expire} · 미출차 ${x.depart}`);
  if (fails.length) {
    say("[실패]");
    for (const f of fails) say(`  ${f}`);
  }
  writeFileSync(process.env.FILL_LOG ?? "fill-dummy-1211.log", log.join("\n"), "utf8");
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { db } = await import("@/server/db");
    await db.$disconnect();
  });
