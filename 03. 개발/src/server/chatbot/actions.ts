"use server";

/**
 * 도움말 챗봇 서버 액션 — 로그인한 웹 사용자의 소속(화주사·3PL)으로 범위와 안내 자료를 정한다.
 * 화면이 보낸 소속은 믿지 않는다.
 */
import { z } from "zod";
import { getActor } from "@/server/session";
import { orgOfRoles } from "@/domain/permissions";
import { CHAT_LIMITS } from "@/domain/chatbot";
import * as svc from "@/server/chatbot/service";

export interface ChatStatus {
  enabled: boolean;
  remaining: number;
}

/** 창을 열 때 — 쓸 수 있는지와 오늘 남은 횟수 */
export async function getChatStatus(): Promise<ChatStatus> {
  const me = await getActor();
  if (!svc.chatEnabled()) return { enabled: false, remaining: 0 };
  return { enabled: true, remaining: Math.max(0, CHAT_LIMITS.perDay - (await svc.usedToday(me.id))) };
}

const AskInput = z.object({
  categoryId: z.string().max(20),
  pathname: z.string().max(200),
  history: z
    .array(z.object({ q: z.string().max(2000), a: z.string().max(4000) }))
    .max(CHAT_LIMITS.perConversation),
  question: z.string().max(2000),
});

export async function askHelp(input: z.infer<typeof AskInput>): Promise<svc.AskResult> {
  const me = await getActor();
  const org = orgOfRoles(me.roles);
  if (!org) return { ok: false, error: "이 계정으로는 도움말을 쓸 수 없습니다." };
  const parsed = AskInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "질문을 다시 입력해 주세요." };
  return svc.ask(me, org, parsed.data);
}
