"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { StrKey } from "@stellar/stellar-sdk";
import {
  HeldRequest,
  HoldReason,
  LeashFactoryClient,
  OwnerAction,
  TESTNET_XLM,
  VaultStatus,
  describe,
  stroopsToXlm,
  xlmToStroops,
} from "leash-sdk";
import { connectWallet, signWithWallet } from "@/lib/wallet";
import { DEMO_VAULT, EXPLORER, FACTORY, RPC, errText, isContractId, short, when } from "@/lib/config";
import { useVault } from "@/lib/useVault";
import { VaultCard, VaultCardSkeleton } from "@/components/VaultCard";
import { Reveals, SuccessCheck, SwapText, Tilt, useToast } from "@/components/motion";

const HOLD_LABEL: Record<HoldReason, string> = {
  [HoldReason.UnknownPayee]: "Unknown payee",
  [HoldReason.OverPerTxCap]: "Over the per-payment cap",
  [HoldReason.OverDailyCap]: "Over the daily cap",
};

const validAddress = (a: string) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const validAmount = (s: string) => /^\d+(\.\d{1,7})?$/.test(s.trim()) && Number(s) > 0;

export default function Dashboard() {
  const toast = useToast();
  const [owner, setOwner] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [vaultId, setVaultId] = useState("");
  const [busy, setBusy] = useState("");
  const [creating, setCreating] = useState(false);
  const v = useVault(vaultId);

  useEffect(() => {
    setVaultId(localStorage.getItem("leash:vault") || DEMO_VAULT);
  }, []);
  useEffect(() => {
    if (isContractId(vaultId)) localStorage.setItem("leash:vault", vaultId);
  }, [vaultId]);

  async function connect() {
    setConnecting(true);
    try {
      setOwner(await connectWallet());
    } catch (e) {
      toast({ kind: "error", text: errText(e) });
    } finally {
      setConnecting(false);
    }
  }

  const isOwner = !!(v.status && owner && v.status.owner === owner);

  /** Build, sign in Varial, submit. Returns the tx hash, or nothing on failure. */
  async function act(label: string, action: OwnerAction): Promise<string | undefined> {
    if (!v.client) return;
    if (!owner) {
      toast({ kind: "info", text: "Connect your wallet first." });
      return;
    }
    setBusy(label);
    try {
      const unsigned = await v.client.buildOwnerTx(owner, action);
      const signed = await signWithWallet(unsigned, owner);
      const { txHash } = await v.client.submit(signed);
      toast({ kind: "ok", text: `${label}: done`, href: `${EXPLORER}/tx/${txHash}` });
      await v.refresh();
      return txHash;
    } catch (e) {
      toast({ kind: "error", text: `${label} failed. ${errText(e)}` });
    } finally {
      setBusy("");
    }
  }

  const s = v.status;
  const locked = !!busy || !isOwner;

  return (
    <div className="app">
      <Reveals />
      <header className="topbar">
        <Link href="/" className="wordmark" aria-label="Leash home">
          Leash
        </Link>
        <VaultSwitcher vaultId={vaultId} owner={owner} onPick={setVaultId} onNew={() => setCreating(true)} />
        {owner ? (
          <span className="owner-chip" title={owner}>
            <span className={`dot ${isOwner ? "ok" : ""}`} aria-hidden="true" />
            {short(owner)}
          </span>
        ) : (
          <button className="btn primary" data-magnet onClick={connect} disabled={connecting}>
            {connecting ? <span className="shimmer">Waiting for Varial…</span> : <SwapText text="Connect Varial" />}
          </button>
        )}
      </header>

      <main className="canvas">
        <div className="title-row" data-reveal>
          <h1>{s ? (s.frozen ? "Your agent is locked" : "Your agent's wallet") : "Your agent's wallet"}</h1>
          {s && (
            <p className="sub">
              Vault{" "}
              <a className="more" href={`${EXPLORER}/contract/${vaultId}`} target="_blank" rel="noreferrer">
                {short(vaultId)} <span className="arrow">→</span>
              </a>
              {owner && !isOwner && <span className="note"> · You're viewing it. Only its owner can make changes.</span>}
              {!owner && <span className="note"> · Read-only until you connect the owner wallet.</span>}
            </p>
          )}
        </div>

        {creating && FACTORY && (
          <CreateLeash
            owner={owner}
            onConnect={connect}
            onClose={() => setCreating(false)}
            onCreated={(id) => {
              setVaultId(id);
              setCreating(false);
            }}
          />
        )}

        {!isContractId(vaultId) && !creating && (
          <section className="panel empty" data-reveal>
            <h2>Open a vault</h2>
            <p>Paste a vault id in the switcher above, or create a new leash for your agent.</p>
            {FACTORY && (
              <button className="btn primary" onClick={() => setCreating(true)}>
                Create a leash
              </button>
            )}
          </section>
        )}

        {isContractId(vaultId) && !s && v.error && (
          <section className="panel empty">
            <h2>Can't read this vault</h2>
            <p className="error-text">{v.error}</p>
            <button className="btn" onClick={() => v.refresh()}>
              Try again
            </button>
          </section>
        )}

        {isContractId(vaultId) && !s && !v.error && (
          <div className="grid">
            <div className="col-main">
              <VaultCardSkeleton />
            </div>
          </div>
        )}

        {s && (
          <div className="grid">
            <div className="col-main">
              <VaultCard
                status={s}
                diary={v.diary}
                action={
                  <button
                    className={`lock-btn ${s.frozen ? "is-locked" : ""}`}
                    data-magnet
                    disabled={locked}
                    title={isOwner ? "" : "Only the owner can do this"}
                    onClick={() => act(s.frozen ? "Unfreeze" : "Freeze", { method: s.frozen ? "unfreeze" : "freeze" })}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path className="sh" d="M8 11V8a4 4 0 0 1 8 0v3" />
                      <rect x="5.5" y="11" width="13" height="9" rx="2" />
                    </svg>
                    <SwapText text={busy === "Freeze" ? "Freezing…" : busy === "Unfreeze" ? "Unfreezing…" : s.frozen ? "Unfreeze" : "Freeze"} />
                  </button>
                }
              />

              <HeldSlips pending={v.pending} disabled={locked} busy={busy} act={act} />

              <section className="panel" data-reveal>
                <div className="panel-head">
                  <h2>Diary</h2>
                  <span className="muted small">Every payment, with the agent's reason</span>
                </div>
                {v.diary.length === 0 ? (
                  <p className="muted">{v.diaryLoading ? <span className="shimmer">Reading the diary…</span> : "Nothing in the last 7 days."}</p>
                ) : (
                  <ol className="diary">
                    {v.diary.slice(0, 12).map((d) => (
                      <li key={`${d.txHash}-${d.entry.type}-${describe(d.entry)}`} className={`ev ${d.entry.type}`}>
                        <span className="ev-text">{describe(d.entry)}</span>
                        <a className="more ev-time" href={`${EXPLORER}/tx/${d.txHash}`} target="_blank" rel="noreferrer">
                          {when(d.at)} <span className="arrow">→</span>
                        </a>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>

            <aside className="col-side">
              <Caps status={s} disabled={locked} busy={busy} act={act} />
              <Payees payees={v.payees} disabled={locked} busy={busy} act={act} />
              <AgentBox status={s} vaultId={vaultId} />
            </aside>
          </div>
        )}
      </main>

      <footer className="app-foot">
        <a className="badge" href="https://stellar.org" target="_blank" rel="noreferrer">
          <span className="badge-text">Built on Stellar · Soroban</span>
        </a>
        <span className="muted small">
          <a href="https://github.com/Trovic1/leash" target="_blank" rel="noreferrer">Source on GitHub</a> · Testnet. Test XLM has no value.
        </span>
      </footer>
    </div>
  );
}

// ---- vault switcher (dropdown that grows from its button) ----------------------

function VaultSwitcher({
  vaultId,
  owner,
  onPick,
  onNew,
}: {
  vaultId: string;
  owner: string;
  onPick: (id: string) => void;
  onNew: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [mine, setMine] = useState<string[]>([]);
  const [paste, setPaste] = useState("");
  const [bad, setBad] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!owner || !FACTORY) return;
    new LeashFactoryClient(FACTORY, RPC).leashesOf(owner).then(setMine).catch(() => setMine([]));
  }, [owner]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const pick = (id: string) => {
    onPick(id);
    setOpen(false);
  };
  const options = [...new Set([...(DEMO_VAULT ? [DEMO_VAULT] : []), ...mine])];

  return (
    <div className="switcher" ref={ref}>
      <button className="btn ghost" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen((o) => !o)}>
        <span className="muted">Vault</span> <span className="num">{vaultId ? short(vaultId) : "none"}</span>
        <span className={`chev ${open ? "up" : ""}`} aria-hidden="true">
          ▾
        </span>
      </button>
      <div className={`menu ${open ? "open" : ""}`} role="menu" hidden={!open}>
        {options.map((id) => (
          <button key={id} role="menuitem" className={`menu-item ${id === vaultId ? "current" : ""}`} onClick={() => pick(id)}>
            <span className="num">{short(id)}</span>
            <span className="muted small">{id === DEMO_VAULT ? "Demo vault" : "Yours"}</span>
          </button>
        ))}
        <form
          className="menu-paste"
          onSubmit={(e) => {
            e.preventDefault();
            if (!isContractId(paste.trim())) {
              setBad(true);
              setTimeout(() => setBad(false), 400);
              return;
            }
            pick(paste.trim());
            setPaste("");
          }}
        >
          <input
            className={`field ${bad ? "shake invalid" : ""}`}
            placeholder="Paste a vault id (C…)"
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            aria-label="Vault id"
          />
        </form>
        {FACTORY && (
          <button
            role="menuitem"
            className="menu-item new"
            onClick={() => {
              setOpen(false);
              onNew();
            }}
          >
            New leash <span className="arrow">→</span>
          </button>
        )}
      </div>
    </div>
  );
}

// ---- held requests as signature slips -----------------------------------------

function HeldSlips({
  pending,
  disabled,
  busy,
  act,
}: {
  pending: HeldRequest[];
  disabled: boolean;
  busy: string;
  act: (label: string, a: OwnerAction) => Promise<string | undefined>;
}) {
  const [done, setDone] = useState<Record<string, "approved" | "denied">>({});
  // A decided slip leaves the vault's list at once; keep it here until its stamp has shown.
  const [kept, setKept] = useState<HeldRequest[]>([]);
  const drop = (id: bigint) => setKept((k) => k.filter((x) => x.id !== id));
  const slips = [...pending, ...kept.filter((k) => !pending.some((p) => p.id === k.id))].sort((a, b) => Number(a.id - b.id));
  const decide = async (r: HeldRequest, method: "approve" | "deny") => {
    const label = `${method === "approve" ? "Approve" : "Deny"} #${r.id}`;
    setKept((k) => [...k, r]);
    const hash = await act(label, { method, id: r.id });
    if (!hash) return drop(r.id);
    setDone((d) => ({ ...d, [r.id.toString()]: method === "approve" ? "approved" : "denied" }));
    setTimeout(() => drop(r.id), 1600);
  };
  return (
    <section className="panel" data-reveal>
      <div className="panel-head">
        <h2>Waiting for you</h2>
        <span className="muted small num">{pending.length} held</span>
      </div>
      {slips.length === 0 ? (
        <p className="muted">Nothing waiting. Payments outside the rules land here for you to approve or deny.</p>
      ) : (
        <div className="slips">
          {slips.map((r) => {
            const d = done[r.id.toString()];
            return (
              <Tilt key={r.id.toString()} className={`slip ${d ? `done ${d}` : ""}`}>
                <div className="slip-main">
                  <p className="slip-amount num">
                    {Number(stroopsToXlm(r.amount)).toLocaleString("en-US", { maximumFractionDigits: 7 })} <span className="unit">XLM</span>
                  </p>
                  <p className="slip-to">
                    to <span className="num">{short(r.to)}</span> · <span className={r.holdReason === HoldReason.UnknownPayee ? "bad" : ""}>{HOLD_LABEL[r.holdReason]}</span>
                  </p>
                  <blockquote className="slip-reason">“{r.reason}”</blockquote>
                </div>
                <div className="slip-side">
                  <span className="slip-no num">#{r.id.toString()}</span>
                  {d ? (
                    <span className="slip-stamp">
                      <SuccessCheck /> {d === "approved" ? "Approved" : "Denied"}
                    </span>
                  ) : (
                    <div className="slip-actions">
                      <button className="btn primary" disabled={disabled} onClick={() => decide(r, "approve")}>
                        <SwapText text={busy === `Approve #${r.id}` ? "Approving…" : "Approve"} />
                      </button>
                      <button className="btn ghost" disabled={disabled} onClick={() => decide(r, "deny")}>
                        <SwapText text={busy === `Deny #${r.id}` ? "Denying…" : "Deny"} />
                      </button>
                    </div>
                  )}
                </div>
              </Tilt>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---- rules: caps and payees ----------------------------------------------------

function Caps({
  status,
  disabled,
  busy,
  act,
}: {
  status: VaultStatus;
  disabled: boolean;
  busy: string;
  act: (label: string, a: OwnerAction) => Promise<string | undefined>;
}) {
  const [perTx, setPerTx] = useState(stroopsToXlm(status.perTxCap));
  const [daily, setDaily] = useState(stroopsToXlm(status.dailyCap));
  const [bad, setBad] = useState<"" | "perTx" | "daily">("");
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setPerTx(stroopsToXlm(status.perTxCap));
    setDaily(stroopsToXlm(status.dailyCap));
  }, [status.perTxCap, status.dailyCap]);

  const save = async () => {
    const which = !validAmount(perTx) ? "perTx" : !validAmount(daily) ? "daily" : "";
    if (which) {
      setBad(which);
      setTimeout(() => setBad(""), 2400);
      return;
    }
    if (await act("Save caps", { method: "set_limits", perTxCap: xlmToStroops(perTx), dailyCap: xlmToStroops(daily) })) {
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    }
  };
  const changed = perTx !== stroopsToXlm(status.perTxCap) || daily !== stroopsToXlm(status.dailyCap);
  return (
    <section className="panel" data-reveal>
      <h2>Caps</h2>
      <div className="fields">
        <label className="fl">
          <span>Per payment</span>
          <span className={`field-wrap ${bad === "perTx" ? "shake invalid" : ""}`}>
            <input className="field num" inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value)} disabled={disabled} />
            <span className="suffix">XLM</span>
          </span>
        </label>
        <label className="fl">
          <span>Per day</span>
          <span className={`field-wrap ${bad === "daily" ? "shake invalid" : ""}`}>
            <input className="field num" inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} disabled={disabled} />
            <span className="suffix">XLM</span>
          </span>
        </label>
      </div>
      {bad && <p className="error-text fade-in">Enter an amount above 0, with up to 7 decimals.</p>}
      <button className="btn primary full" disabled={disabled || (!changed && !saved)} onClick={save}>
        <SwapText text={busy === "Save caps" ? "Saving…" : saved ? "Saved" : "Save caps"} />
      </button>
    </section>
  );
}

function Payees({
  payees,
  disabled,
  busy,
  act,
}: {
  payees: { address: string; label: string }[];
  disabled: boolean;
  busy: string;
  act: (label: string, a: OwnerAction) => Promise<string | undefined>;
}) {
  const [addr, setAddr] = useState("");
  const [label, setLabel] = useState("");
  const [bad, setBad] = useState(false);
  const add = async () => {
    if (!validAddress(addr.trim())) {
      setBad(true);
      setTimeout(() => setBad(false), 2400);
      return;
    }
    if (await act("Allow payee", { method: "allow", payee: addr.trim(), label: label.trim() || short(addr.trim()) })) {
      setAddr("");
      setLabel("");
    }
  };
  return (
    <section className="panel" data-reveal>
      <div className="panel-head">
        <h2>Approved payees</h2>
        <span className="muted small num">{payees.length} of 50</span>
      </div>
      {payees.length === 0 && <p className="muted">No one yet. The agent can't pay anyone until you add them.</p>}
      <ul className="payees">
        {payees.map((p) => (
          <li key={p.address}>
            <span>
              <b>{p.label}</b> <span className="muted num small">{short(p.address)}</span>
            </span>
            <button className="btn ghost sm" disabled={disabled} onClick={() => act("Remove payee", { method: "remove", payee: p.address })}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <div className="fields">
        <span className={`field-wrap ${bad ? "shake invalid" : ""}`}>
          <input className="field num" placeholder="Address (G… or C…)" value={addr} onChange={(e) => setAddr(e.target.value)} disabled={disabled} aria-label="Payee address" />
        </span>
        <input className="field" placeholder="Name" maxLength={64} value={label} onChange={(e) => setLabel(e.target.value)} disabled={disabled} aria-label="Payee name" />
      </div>
      {bad && <p className="error-text fade-in">That isn't a Stellar address.</p>}
      <button className="btn full" disabled={disabled || !addr} onClick={add}>
        <SwapText text={busy === "Allow payee" ? "Adding…" : "Allow payee"} />
      </button>
    </section>
  );
}

function AgentBox({ status, vaultId }: { status: VaultStatus; vaultId: string }) {
  return (
    <section className="panel" data-reveal>
      <h2>Agent and funding</h2>
      <dl className="kv">
        <dt>Agent key</dt>
        <dd>
          <Copy value={status.agent} />
        </dd>
        <dt>Vault address</dt>
        <dd>
          <Copy value={vaultId} />
        </dd>
      </dl>
      <p className="muted small">Send testnet XLM to the vault address to fund it. The agent's key can sign payments and nothing else.</p>
    </section>
  );
}

function Copy({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="copy"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }}
      aria-label={`Copy ${value}`}
    >
      <span className="num">{short(value)}</span>
      <span className={`icon-swap ${copied ? "on" : ""}`} aria-hidden="true">
        <svg className="i-copy" viewBox="0 0 24 24">
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
        </svg>
        <svg className="i-done" viewBox="0 0 24 24">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
    </button>
  );
}

// ---- create a leash ------------------------------------------------------------

function CreateLeash({
  owner,
  onConnect,
  onClose,
  onCreated,
}: {
  owner: string;
  onConnect: () => void;
  onClose: () => void;
  onCreated: (id: string) => void;
}) {
  const toast = useToast();
  const [agent, setAgent] = useState("");
  const [perTx, setPerTx] = useState("5");
  const [daily, setDaily] = useState("20");
  const [bad, setBad] = useState("");
  const [busy, setBusy] = useState(false);

  async function create() {
    const problem = !StrKey.isValidEd25519PublicKey(agent.trim())
      ? "agent"
      : agent.trim() === owner
        ? "same"
        : !validAmount(perTx)
          ? "perTx"
          : !validAmount(daily)
            ? "daily"
            : "";
    if (problem) {
      setBad(problem);
      setTimeout(() => setBad(""), 2400);
      return;
    }
    setBusy(true);
    try {
      const factory = new LeashFactoryClient(FACTORY, RPC);
      const { xdr, vault } = await factory.buildCreateTx({
        owner,
        agent: agent.trim(),
        token: TESTNET_XLM,
        perTxCap: xlmToStroops(perTx),
        dailyCap: xlmToStroops(daily),
      });
      const hash = await factory.submit(await signWithWallet(xdr, owner));
      toast({ kind: "ok", text: "Leash created. Send it some testnet XLM to fund it.", href: `${EXPLORER}/tx/${hash}` });
      onCreated(vault);
    } catch (e) {
      toast({ kind: "error", text: `Create failed. ${errText(e)}` });
    } finally {
      setBusy(false);
    }
  }

  const msg: Record<string, string> = {
    agent: "The agent key must be a Stellar public key (G…).",
    same: "Use a different key for the agent than your own.",
    perTx: "Enter a per-payment cap above 0.",
    daily: "Enter a daily cap above 0.",
  };

  return (
    <section className="panel create" data-reveal>
      <div className="panel-head">
        <h2>New leash</h2>
        <button className="btn ghost sm" onClick={onClose}>
          Close
        </button>
      </div>
      {!owner ? (
        <>
          <p>Connect the wallet that will own this leash. You'll approve held payments and freeze it from there.</p>
          <button className="btn primary" onClick={onConnect}>
            Connect Varial
          </button>
        </>
      ) : (
        <>
          <div className="fields three">
            <label className="fl wide">
              <span>Agent public key</span>
              <span className={`field-wrap ${bad === "agent" || bad === "same" ? "shake invalid" : ""}`}>
                <input className="field num" placeholder="G…" value={agent} onChange={(e) => setAgent(e.target.value)} />
              </span>
            </label>
            <label className="fl">
              <span>Per payment</span>
              <span className={`field-wrap ${bad === "perTx" ? "shake invalid" : ""}`}>
                <input className="field num" inputMode="decimal" value={perTx} onChange={(e) => setPerTx(e.target.value)} />
                <span className="suffix">XLM</span>
              </span>
            </label>
            <label className="fl">
              <span>Per day</span>
              <span className={`field-wrap ${bad === "daily" ? "shake invalid" : ""}`}>
                <input className="field num" inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value)} />
                <span className="suffix">XLM</span>
              </span>
            </label>
          </div>
          {bad && <p className="error-text fade-in">{msg[bad]}</p>}
          <button className="btn primary" data-magnet disabled={busy} onClick={create}>
            <SwapText text={busy ? "Creating…" : "Create leash"} />
          </button>
        </>
      )}
    </section>
  );
}
