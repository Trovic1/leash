"use client";
import { ReactNode } from "react";
import { DiaryEvent, VaultStatus, stroopsToXlm } from "leash-sdk";
import { CountUp } from "./motion";
import { LeashLine } from "./LeashLine";

const xlm = (n: bigint) => Number(stroopsToXlm(n));

/** The one line under the title: today's finding, in plain words. */
export function finding(s: VaultStatus, diary: DiaryEvent[]): string {
  const time = (d: Date) => d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (s.frozen) {
    const ev = diary.find((d) => d.entry.type === "frozen");
    const byOwner = ev?.entry.type === "frozen" && ev.entry.byOwner;
    if (byOwner) return `You froze it${ev ? ` at ${time(ev.at)}` : ""}. The agent can't pay until you unfreeze it.`;
    return `${s.strikesToday || 3} tries to an unknown address. Frozen${ev ? ` at ${time(ev.at)}` : ""}.`;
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
        strikes={status.strikesToday}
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
            Strikes <b className={status.strikesToday ? "bad" : ""}>{status.strikesToday} of 3</b>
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
