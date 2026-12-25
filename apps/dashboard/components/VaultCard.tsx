"use client";
import { ReactNode } from "react";
import { DiaryEvent, VaultStatus, stroopsToXlm } from "leash-sdk";
import { CountUp } from "./motion";
import { LeashLine } from "./LeashLine";
import { when } from "@/lib/config";

const xlm = (n: bigint) => Number(stroopsToXlm(n));

/** The latest freeze in the diary (newest first), and who did it. */
function lastFreeze(diary: DiaryEvent[]) {
  for (const d of diary) if (d.entry.type === "frozen") return { at: d.at, byOwner: d.entry.byOwner };
}

/** The one line under the title: today's finding, in plain words. */
export function finding(s: VaultStatus, diary: DiaryEvent[]): string {
  if (s.frozen) {
    const ev = lastFreeze(diary);
    if (!ev) return "Frozen. The agent can't pay until the owner unfreezes it.";
    if (ev.byOwner) return `Frozen by the owner, ${when(ev.at)}. The agent can't pay.`;
    return `3 tries to an unknown address. Frozen ${when(ev.at)}.`;
  }
  const n = s.pending.length;
  if (n) return `${n} payment${n > 1 ? "s" : ""} wait${n > 1 ? "" : "s"} for you.`;
  const left = xlm(s.dailyCap) - xlm(s.spentToday);
  return `${left.toLocaleString("en-US")} XLM left to spend today.`;
}

export function VaultCard({
  status,
  diary,
  action,
  compact,
}: {
  status: VaultStatus;
  diary: DiaryEvent[];
  action?: ReactNode;
  compact?: boolean;
}) {
  const spent = xlm(status.spentToday);
  const cap = xlm(status.dailyCap);
  const perTx = xlm(status.perTxCap);
  // The contract clears strikes at midnight UTC, but a tripped vault stays frozen.
  const tripped = status.frozen && lastFreeze(diary)?.byOwner === false;
  const strikes = tripped ? 3 : status.strikesToday;
  const pct = cap > 0 ? Math.min(1, spent / cap) : 0;
  return (
    <section className={`vault-card ${status.frozen ? "frozen" : ""} ${compact ? "compact" : ""}`} data-ui>
      <div className="vault-head">
        <div>
          <p className="label">Balance</p>
          <p className="balance">
            <CountUp value={xlm(status.balance)} decimals={xlm(status.balance) % 1 ? 2 : 0} /> <span className="unit">XLM</span>
          </p>
          <p className={`finding ${status.frozen ? "bad" : ""}`}>{finding(status, diary)}</p>
        </div>
        {action}
      </div>

      <LeashLine
        frozen={status.frozen}
        strikes={strikes}
        label={status.frozen ? "The leash is locked" : `The leash is slack, ${status.strikesToday} of 3 strikes`}
      />

      <div className="spend">
        <div className="spend-row">
          <p className="label">Spent today</p>
          <p className="num">
            <CountUp value={spent} decimals={spent % 1 ? 2 : 0} /> <span className="muted">of {cap.toLocaleString("en-US")} XLM</span>
          </p>
        </div>
        <div className="bar" role="meter" aria-valuemin={0} aria-valuemax={cap} aria-valuenow={spent} aria-label="Spent today">
          <span className="fill" style={{ transform: `scaleX(${pct})` }} />
          {cap > 0 && <span className="tick" style={{ left: `${Math.min(100, (perTx / cap) * 100)}%` }} />}
        </div>
        <div className="spend-meta">
          <span>{perTx.toLocaleString("en-US")} XLM max per payment</span>
          <span>
            Strikes <b className={strikes ? "bad" : ""}>{strikes} of 3</b>
          </span>
        </div>
      </div>
    </section>
  );
}

export function VaultCardSkeleton() {
  return (
    <section className="vault-card skeleton" aria-busy="true" aria-label="Loading the vault">
      <span className="sk" style={{ width: 80, height: 12 }} />
      <span className="sk" style={{ width: 200, height: 40, marginTop: 10 }} />
      <span className="sk" style={{ width: 260, height: 14, marginTop: 12 }} />
      <span className="sk" style={{ width: "100%", height: 90, marginTop: 20 }} />
      <span className="sk" style={{ width: "100%", height: 10, marginTop: 20 }} />
    </section>
  );
}
