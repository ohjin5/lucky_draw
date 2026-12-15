import { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Maximize, QrCode } from 'lucide-react';
import type { EventSettings, OperationMode, Participant, Prize, WinnerRecord } from '../types/luckyDraw';
import type { DrawExecutionResult } from '../App';
import { shuffleAudio } from '../utils/shuffleAudio';
import { adminFetch } from '../utils/adminApi';
import { normalizeParticipants } from '../utils/drawLogic';
import LottoGlobe, { ballColor, digits } from './LottoGlobe';
import './lotto.css';

interface Props {
  mode: OperationMode;
  participants: Participant[];
  prizes: Prize[];
  winners: WinnerRecord[];
  settings: EventSettings;
  loading: boolean;
  error?: string;
  draw: (id: string, request: string, prize: Prize, excluded: string[]) => Promise<DrawExecutionResult>;
  invalidate: (
    id: string,
    reason: string,
    options: { participantId: string; markAbsent: true; skipRefresh: true },
  ) => Promise<{ ok: boolean; message?: string }>;
  refresh: () => Promise<void>;
  clear: () => void;
  admin: () => void;
  initialPrizeId: string;
  shuffle: (id: string) => void;
  qr: () => void;
}
type Slot = WinnerRecord | null;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
function Ball({ winner }: { winner: Slot }) {
  return (
    <span
      className="lottoBall"
      style={{ backgroundColor: winner ? ballColor(winner.participantNumber) : undefined }}
    >
      {winner && <b>{digits(winner.participantNumber)}</b>}
    </span>
  );
}
function mask(name: string) {
  return name.slice(0, 1) + '○' + name.slice(2);
}

export default function LottoArena(p: Props) {
  const live = p.mode === 'live';
  const [selected, select] = useState(p.initialPrizeId);
  const [roster, setRoster] = useState(p.participants);
  const [sound, setSound] = useState(true);
  const [offline, setOffline] = useState(false);
  const [slots, show] = useState<Slot[]>([]);
  const [marked, mark] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, fail] = useState('');
  const [confirmAll, confirm] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  const retry = useRef<null | (() => void)>(null);
  const prize =
    p.prizes.find((x) => x.id === selected) ??
    p.prizes.find((x) => x.quantity > x.drawnCount && x.status !== 'INACTIVE');
  const remaining = prize ? Math.min(5, prize.quantity - prize.drawnCount) : 0;
  const available = roster.filter(
    (x) =>
      !x.excluded &&
      (p.settings.allowDuplicateWinners ||
        !p.winners.some((w) => w.status === 'CONFIRMED' && w.participantId === x.id)),
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => setRoster(p.participants), [p.participants]);
  useEffect(() => {
    if (!live || slots.length || p.loading) return;
    let stopped = false,
      timer = 0;
    async function poll() {
      try {
        const res = await adminFetch('/api/admin/participants?mode=live');
        const data = await res.json();
        if (!res.ok || !data.success) throw Error();
        if (!stopped) {
          setRoster(normalizeParticipants(data.participants));
          setOffline(false);
        }
      } catch {
        if (!stopped) setOffline(true);
      }
      if (!stopped) timer = window.setTimeout(poll, 5000);
    }
    timer = window.setTimeout(poll, 5000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [live, slots.length, p.loading]);

  function start(replace: number[] = []) {
    if (lock.current || !prize) return;
    const target = prize;
    const next: Slot[] = slots.length ? [...slots] : Array(remaining).fill(null);
    const absent = replace.map((i) => next[i]!).filter(Boolean);
    const excluded = new Set(next.flatMap((w) => (w ? [w.participantId] : [])));
    if (available.filter((x) => !excluded.has(x.id)).length < (replace.length || remaining)) {
      fail('추첨 가능한 인원이 부족합니다.');
      return;
    }
    if (sound) {
      shuffleAudio.setMuted(false);
      shuffleAudio.unlock();
      shuffleAudio.playActivation();
    }
    select(target.id);
    confirm(false);
    mark([]);
    // Keep the current step and its request id on transport errors.
    let pending = '',
      removed = 0;
    async function run() {
      if (lock.current) return;
      lock.current = true;
      setBusy(true);
      fail('');
      show([...next]);
      try {
        while (removed < absent.length && mounted.current) {
          const w = absent[removed];
          const result = await p.invalidate(w.roundId, '현장 불참', {
            participantId: w.participantId,
            markAbsent: true,
            skipRefresh: true,
          });
          if (!result.ok) throw Error(result.message || '불참 처리 실패');
          next[replace[removed++]] = null;
          show([...next]);
        }
        let first = true;
        for (let i = 0; i < next.length; i++) {
          if (next[i]) continue;
          if (!mounted.current) return;
          pending ||= 'lotto-' + Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
          const [result] = await Promise.all([
            p.draw(target.id, pending, target, [...excluded]),
            wait(first ? 3000 : 950),
          ]);
          first = false;
          if (!result.ok || !result.winnerRecord) throw Error(result.message || '추첨 실패');
          next[i] = result.winnerRecord;
          excluded.add(result.winnerRecord.participantId);
          pending = '';
          if (sound && mounted.current) shuffleAudio.playFinalLock();
          show([...next]);
        }
        retry.current = null;
        await wait(1000);
        if (sound && mounted.current) shuffleAudio.playWinnerFanfare();
        if (mounted.current) await p.refresh();
      } catch (e) {
        retry.current = run;
        fail(e instanceof Error ? e.message : '연결을 확인하세요.');
      } finally {
        lock.current = false;
        setBusy(false);
      }
    }
    void run();
  }
  const ready =
    !!prize && prize.status !== 'INACTIVE' && remaining > 0 && !p.loading && !offline && !p.error && available.length >= remaining;
  return (
    <main className="lotto">
      <header>
        <strong>
          <ShieldCheck /> 2026 정보보호 페스타
        </strong>
        <span>
          {live ? '실제 운영' : '시뮬레이션'}　● {offline ? '연결 확인 중' : roster.length + '명'}
        </span>
        {!slots.length && (
          <>
            <button onClick={() => setSound(!sound)}>효과음 {sound ? '켜짐' : '꺼짐'}</button>
            <button onClick={p.qr}>
              <QrCode /> 참가 QR
            </button>
            <button onClick={p.admin}>관리자</button>
          </>
        )}
        <button
          aria-label="전체 화면"
          onClick={() =>
            document.fullscreenElement
              ? document.exitFullscreen()
              : document.documentElement.requestFullscreen()
          }
        >
          <Maximize />
        </button>
      </header>
      <section>
        {!slots.length && (
          <aside>
            <nav>
              <button onClick={() => p.shuffle(prize?.id || '')}>디지털 셔플</button>
              <b>3D 로또</b>
            </nav>
            <h1>경품 선택</h1>
            <div className="prizeList">
              {[...p.prizes].reverse().map((x) => (
                <button
                  key={x.id}
                  disabled={x.drawnCount >= x.quantity || x.status === 'INACTIVE'}
                  aria-pressed={prize?.id === x.id}
                  onClick={() => {
                    select(x.id);
                    fail('');
                  }}
                >
                  <b>{x.rank}</b> {x.name}
                  <small>{x.quantity > x.drawnCount ? x.quantity - x.drawnCount + '명' : '완료'}</small>
                </button>
              ))}
            </div>
            <button className="go" disabled={!ready} onClick={() => start()}>
              {p.loading ? '불러오는 중' : !prize ? '추첨 완료' : remaining + '명 추첨 시작'}
            </button>
            {(p.error || offline || failure || available.length < remaining) && (
              <button onClick={() => void p.refresh()}>
                {p.error || failure || (offline ? '연결 오류' : '추첨 인원 부족')} · 새로고침
              </button>
            )}
          </aside>
        )}
        <article>
          {!!slots.length && (
            <h1>
              {prize?.rank} {prize?.name} · {slots.filter(Boolean).length}/{slots.length}
            </h1>
          )}
          <LottoGlobe
            people={roster.filter((x) => !x.excluded && !slots.some((w) => w?.participantId === x.id))}
            spinning={busy}
          />
          {!!slots.length && (
            <div className="tray">
              {slots.map((w, i) => (
                <Ball key={i} winner={w} />
              ))}
            </div>
          )}
        </article>
      </section>
      {!!slots.length && !busy && (
        <div className="lottoCover">
          <div role="dialog" aria-modal="true">
            <h1>{retry.current ? '추첨 일시 중지' : '당첨을 축하합니다!'}</h1>
            <p>
              {prize?.rank} {prize?.name} · {slots.length}명
            </p>
            {slots.map(
              (w, i) =>
                w && (
                  <label key={w.roundId}>
                    <input
                      type="checkbox"
                      aria-label={digits(w.participantNumber) + ' 불참'}
                      checked={marked.includes(i)}
                      disabled={!!retry.current || confirmAll}
                      onChange={() =>
                        mark(marked.includes(i) ? marked.filter((n) => n !== i) : [...marked, i])
                      }
                    />
                    <Ball winner={w} />
                    <span>{w.department}</span>
                    <b>{mask(w.name)}</b>
                    <small>{marked.includes(i) ? '불참' : ''}</small>
                  </label>
                ),
            )}
            {failure && <p role="alert">{failure}</p>}
            {confirmAll && <p>전원을 불참 처리하고 이후 추첨에서 제외할까요?</p>}
            <footer>
              {retry.current ? (
                <>
                  <button onClick={p.admin}>관리자 이력 확인</button>
                  <button className="go" onClick={() => retry.current?.()}>
                    이어서 재시도
                  </button>
                </>
              ) : confirmAll ? (
                <>
                  <button onClick={() => confirm(false)}>취소</button>
                  <button className="go" onClick={() => start(slots.map((_, i) => i))}>
                    전원 불참 및 재추첨
                  </button>
                </>
              ) : (
                <>
                  <button onClick={() => confirm(true)}>전원 재추첨</button>
                  <button
                    className="go"
                    disabled={!marked.length}
                    onClick={() => (marked.length === slots.length ? confirm(true) : start(marked))}
                  >
                    선택 {marked.length}명 재추첨
                  </button>
                  <button
                    disabled={!!marked.length}
                    onClick={() => {
                      p.clear();
                      show([]);
                      select('');
                      fail('');
                    }}
                  >
                    결과 확정
                  </button>
                </>
              )}
            </footer>
          </div>
        </div>
      )}
    </main>
  );
}
