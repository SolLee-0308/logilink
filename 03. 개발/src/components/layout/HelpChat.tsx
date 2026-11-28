"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { CHAT_CATEGORIES, CHAT_LIMITS, OTHER_CATEGORY, categoryOf, recommendCategory, type ChatOrg } from "@/domain/chatbot";
import { askHelp, getChatStatus } from "@/server/chatbot/actions";
import { useStickBottomLift } from "./ScrollTopButton";
import styles from "./HelpChat.module.css";

interface Msg {
  role: "user" | "bot" | "notice";
  text: string;
}

/**
 * 도움말 — 모든 Web 화면 오른쪽 아래 버튼 → '사용법 도우미' 창 (2026-11-21·11-28 Sol)
 * 1) 질문 범위를 고른다(지금 화면에 맞는 범위를 맨 위에 추천) → 2) 그 범위 안에서 묻고 답한다.
 * 대화는 이 창에만 있고 저장하지 않는다. 새로 고침하면 사라진다.
 */
export function HelpChat({ org, enabled }: { org: ChatOrg; enabled: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [turns, setTurns] = useState<{ q: string; a: string }[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  // 화면 아래 저장·처리 줄이 보이면 그 위로 올린다
  const lift = useStickBottomLift();
  const base = lift ? lift + 12 : 24;

  const categories = CHAT_CATEGORIES[org];
  const recommended = recommendCategory(org, pathname);
  const category = categoryId ? categoryOf(org, categoryId) : null;
  const full = turns.length >= CHAT_LIMITS.perConversation;
  const outOfToday = remaining === 0;

  // 창을 열 때마다 남은 횟수를 새로 읽는다
  useEffect(() => {
    if (!open || !enabled) return;
    let alive = true;
    getChatStatus()
      .then((s) => alive && setRemaining(s.enabled ? s.remaining : 0))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [open, enabled]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [msgs, busy]);

  useEffect(() => {
    if (open && category) inputRef.current?.focus();
  }, [open, category]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const close = () => {
    setOpen(false);
    btnRef.current?.focus();
  };

  const reset = () => {
    setCategoryId(null);
    setMsgs([]);
    setTurns([]);
    setDraft("");
  };

  const pick = (id: string) => {
    reset();
    setCategoryId(id);
    const c = categoryOf(org, id);
    setMsgs([
      {
        role: "notice",
        text:
          id === OTHER_CATEGORY
            ? "궁금한 내용을 자유롭게 입력하세요. 로지링크 사용법 안에서 찾아 답합니다."
            : `'${c?.label}' 안에서 찾아 답합니다. 궁금한 내용을 입력하세요.`,
      },
    ]);
  };

  const send = async () => {
    const q = draft.trim();
    if (!q || busy || !categoryId || full || outOfToday) return;
    setBusy(true);
    setDraft("");
    setMsgs((m) => [...m, { role: "user", text: q }]);
    try {
      const r = await askHelp({ categoryId, pathname, history: turns, question: q });
      if (r.ok) {
        setMsgs((m) => [...m, { role: "bot", text: r.answer }]);
        setTurns((t) => [...t, { q, a: r.answer }]);
        setRemaining(r.remaining);
      } else {
        setMsgs((m) => [...m, { role: "notice", text: r.error }]);
        if (r.remaining !== undefined) setRemaining(r.remaining);
        // 보내지 못한 질문은 입력칸에 돌려놓는다 (한도 초과는 제외)
        if (r.code !== "LIMIT") setDraft(q);
      }
    } catch {
      setMsgs((m) => [...m, { role: "notice", text: "답을 받지 못했습니다. 잠시 후 다시 시도하세요." }]);
      setDraft(q);
    } finally {
      setBusy(false);
    }
  };

  const ordered = recommended ? [categories.find((c) => c.id === recommended)!, ...categories.filter((c) => c.id !== recommended)] : categories;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={styles.fab}
        data-open={open || undefined}
        style={lift ? { bottom: `calc(${base}px + env(safe-area-inset-bottom, 0px))` } : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        aria-expanded={open}
        aria-controls="help-chat"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="8" cy="8" r="6.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6.2 6.3a1.9 1.9 0 1 1 2.6 1.7c-.5.2-.8.6-.8 1.1v.4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="8" cy="11.6" r=".9" fill="currentColor" />
        </svg>
        도움말
      </button>

      {open && (
        <section
          id="help-chat"
          className={styles.panel}
          role="dialog"
          aria-label="사용법 도우미"
          style={lift ? { bottom: `calc(${base + 52}px + env(safe-area-inset-bottom, 0px))` } : undefined}
        >
          <header className={styles.head}>
            <div className={styles.title}>
              <strong>사용법 도우미</strong>
              {enabled && remaining !== null && <span className={styles.quota}>오늘 {remaining}회 남음</span>}
            </div>
            <div className={styles.headBtns}>
              {enabled && category && (
                <button type="button" className={styles.textBtn} onClick={reset}>
                  새 대화
                </button>
              )}
              <button type="button" className={styles.iconBtn} onClick={close} aria-label="닫기" title="닫기">
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                </svg>
              </button>
            </div>
          </header>

          {!enabled ? (
            <div className={styles.empty}>
              <p className={styles.emptyTitle}>도움말은 준비 중입니다.</p>
              <p className={styles.emptyText}>사용법 안내 챗봇을 곧 열 예정입니다.</p>
            </div>
          ) : !category ? (
            <div className={styles.picker}>
              <p className={styles.lead}>어떤 내용이 궁금하세요? 범위를 고르면 그 안에서 찾아 답합니다.</p>
              <ul className={styles.cats}>
                {ordered.map((c) => (
                  <li key={c.id}>
                    <button type="button" className={styles.cat} data-recommended={c.id === recommended || undefined} onClick={() => pick(c.id)}>
                      <span>{c.id === OTHER_CATEGORY ? "기타 (직접 입력)" : c.label}</span>
                      {c.id === recommended && <span className={styles.tag}>지금 화면</span>}
                    </button>
                  </li>
                ))}
              </ul>
              <p className={styles.foot}>
                사용법만 안내합니다. 데이터 조회나 처리는 하지 않으며, 대화 내용은 저장하지 않습니다.
              </p>
            </div>
          ) : (
            <>
              <div className={styles.scope}>
                <span>
                  범위: <strong>{category.id === OTHER_CATEGORY ? "기타" : category.label}</strong>
                </span>
                <button type="button" className={styles.textBtn} onClick={reset}>
                  범위 바꾸기
                </button>
              </div>
              <div ref={listRef} className={styles.list} aria-live="polite">
                {msgs.map((m, i) => (
                  <p key={i} className={styles.msg} data-role={m.role}>
                    {m.text}
                  </p>
                ))}
                {busy && (
                  <p className={styles.msg} data-role="bot" data-busy>
                    답을 찾는 중입니다…
                  </p>
                )}
                {full && <p className={styles.msg} data-role="notice">이 대화에서는 {CHAT_LIMITS.perConversation}번까지 질문할 수 있습니다. [새 대화]를 눌러 다시 시작하세요.</p>}
              </div>
              <form
                className={styles.form}
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <textarea
                  ref={inputRef}
                  className={styles.input}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value.slice(0, CHAT_LIMITS.questionChars))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={outOfToday ? "오늘 질문 횟수를 모두 썼습니다." : full ? "[새 대화]를 눌러 주세요." : "질문을 입력하세요 (Enter 보내기, Shift+Enter 줄바꿈)"}
                  rows={2}
                  disabled={busy || full || outOfToday}
                  aria-label="질문"
                />
                <div className={styles.formRow}>
                  <span className={styles.count}>
                    {turns.length}/{CHAT_LIMITS.perConversation} 문답 · {draft.length}/{CHAT_LIMITS.questionChars}자
                  </span>
                  <button type="submit" className={styles.send} disabled={busy || !draft.trim() || full || outOfToday}>
                    보내기
                  </button>
                </div>
              </form>
            </>
          )}
        </section>
      )}
    </>
  );
}
