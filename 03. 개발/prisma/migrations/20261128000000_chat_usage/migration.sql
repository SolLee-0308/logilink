-- 도움말 챗봇 사용 횟수 (2026-11-28, 챗봇 신규 기능)
-- 1인 하루 한도(15회)를 세는 데만 쓴다. 질문·답변 내용은 저장하지 않는다 (2026-11-21 Sol).

CREATE TABLE "tb_chat_usage" (
    "user_id" INTEGER NOT NULL,
    "usage_date" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tb_chat_usage_pkey" PRIMARY KEY ("user_id","usage_date")
);
