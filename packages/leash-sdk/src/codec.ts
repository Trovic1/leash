/**
 * Pure conversions between JavaScript values and Soroban ScVals for the
 * Leash vault. No network here, so all of it is unit-tested.
 */
import { Address, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  DiaryEntry,
  HeldRequest,
  HoldReason,
  Payee,
  PayResult,
  RequestStatus,
  VaultStatus,
} from "./types.js";

export const STROOPS_PER_XLM = 10_000_000n;

/** "1.5" XLM -> 15_000_000n stroops. Up to 7 decimals; rejects anything else. */
export function xlmToStroops(xlm: string | number): bigint {
  const text = typeof xlm === "number" ? xlm.toString() : xlm.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(text)) {
    throw new Error(`Not a valid XLM amount: "${text}" (use up to 7 decimals)`);
  }
  const [whole, frac = ""] = text.split(".");
  return BigInt(whole) * STROOPS_PER_XLM + BigInt(frac.padEnd(7, "0"));
}

/** 15_000_000n -> "1.5" */
export function stroopsToXlm(stroops: bigint): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const whole = abs / STROOPS_PER_XLM;
  const frac = (abs % STROOPS_PER_XLM).toString().padStart(7, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""}`;
}

// ---- arguments --------------------------------------------------------------

export const arg = {
  address: (a: string) => new Address(a).toScVal(),
  i128: (n: bigint) => nativeToScVal(n, { type: "i128" }),
  u64: (n: bigint | number) => nativeToScVal(BigInt(n), { type: "u64" }),
  string: (s: string) => nativeToScVal(s, { type: "string" }),
};

/** Byte length the contract will see (it limits bytes, not characters). */
export function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

// ---- results ----------------------------------------------------------------

/** `PayResult::Paid` is `["Paid"]`, `PayResult::Held(id)` is `["Held", id]`. */
export function decodePayResult(val: xdr.ScVal): PayResult {
  const native = scValToNative(val) as [string, bigint?];
  if (native[0] === "Paid") return { kind: "paid" };
  if (native[0] === "Held") return { kind: "held", id: BigInt(native[1]!) };
  throw new Error(`Unexpected PayResult: ${JSON.stringify(native)}`);
}

export function decodeStatus(val: xdr.ScVal): VaultStatus {
  const n = scValToNative(val);
  return {
    owner: n.owner,
    agent: n.agent,
    token: n.token,
    perTxCap: BigInt(n.per_tx_cap),
    dailyCap: BigInt(n.daily_cap),
    frozen: Boolean(n.frozen),
    balance: BigInt(n.balance),
    spentToday: BigInt(n.spent_today),
    strikesToday: Number(n.strikes_today),
    pending: (n.pending as Array<bigint | number>).map((x) => BigInt(x)),
  };
}

export function decodeRequest(val: xdr.ScVal): HeldRequest {
  return requestFromNative(scValToNative(val));
}

function requestFromNative(n: any): HeldRequest {
  return {
    id: BigInt(n.id),
    to: n.to,
    amount: BigInt(n.amount),
    reason: String(n.reason),
    holdReason: Number(n.hold_reason) as HoldReason,
    status: Number(n.status) as RequestStatus,
    createdAt: new Date(Number(n.created_at) * 1000),
  };
}

export function decodePayees(val: xdr.ScVal): Payee[] {
  return (scValToNative(val) as any[]).map((p) => ({ address: p.address, label: String(p.label) }));
}

// ---- events -----------------------------------------------------------------

/**
 * Turn one vault event (topics + data) into a diary entry.
 * Topics are ["leash", <name>, ...indexed fields]; data is a map of the rest.
 */
export function decodeEvent(topics: xdr.ScVal[], data: xdr.ScVal): DiaryEntry {
  const t = topics.map((x) => scValToNative(x));
  if (t[0] !== "leash") return { type: "unknown", name: String(t[0]) };
  const d = scValToNative(data) ?? {};
  switch (t[1]) {
    case "paid":
      return { type: "paid", to: t[2], amount: BigInt(d.amount), reason: String(d.reason) };
    case "held":
      return {
        type: "held",
        id: BigInt(t[2]),
        to: d.to,
        amount: BigInt(d.amount),
        reason: String(d.reason),
        holdReason: Number(d.hold_reason) as HoldReason,
      };
    case "approved":
      return { type: "approved", id: BigInt(t[2]), to: d.to, amount: BigInt(d.amount), reason: String(d.reason) };
    case "denied":
      return { type: "denied", id: BigInt(t[2]), reason: String(d.reason) };
    case "frozen":
      return { type: "frozen", byOwner: Boolean(d.by_owner) };
    case "unfrozen":
      return { type: "unfrozen", strikesCleared: Number(d.strikes_cleared) };
    case "tripped":
      return { type: "tripped", strikes: Number(d.strikes), lastTo: d.last_to, lastReason: String(d.last_reason) };
    case "allowed":
      return { type: "allowed", payee: t[2], label: String(d.label) };
    case "removed":
      return { type: "removed", payee: t[2] };
    case "limits":
      return { type: "limits", perTxCap: BigInt(d.per_tx_cap), dailyCap: BigInt(d.daily_cap) };
    case "agent":
      return { type: "agent", agent: d.agent };
    case "withdrawn":
      return { type: "withdrawn", to: t[2], amount: BigInt(d.amount) };
    default:
      return { type: "unknown", name: String(t[1]) };
  }
}

/** One plain-English line for the diary. */
export function describe(entry: DiaryEntry): string {
  const xlm = (n: bigint) => `${stroopsToXlm(n)} XLM`;
  const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  const why: Record<HoldReason, string> = {
    [HoldReason.UnknownPayee]: "unknown payee",
    [HoldReason.OverPerTxCap]: "over the per-payment cap",
    [HoldReason.OverDailyCap]: "over the daily cap",
  };
  switch (entry.type) {
    case "paid":
      return `Paid ${xlm(entry.amount)} to ${short(entry.to)}: "${entry.reason}"`;
    case "held":
      return `Held #${entry.id} (${why[entry.holdReason]}): ${xlm(entry.amount)} to ${short(entry.to)}: "${entry.reason}"`;
    case "approved":
      return `You approved #${entry.id}: ${xlm(entry.amount)} to ${short(entry.to)}`;
    case "denied":
      return `You denied #${entry.id}`;
    case "frozen":
      return entry.byOwner ? "You froze the wallet" : "Tripwire froze the wallet";
    case "unfrozen":
      return "You unfroze the wallet";
    case "tripped":
      return `Tripwire: ${entry.strikes} blocked tries to unknown payees today. Last: "${entry.lastReason}"`;
    case "allowed":
      return `Payee allowed: ${entry.label} (${short(entry.payee)})`;
    case "removed":
      return `Payee removed: ${short(entry.payee)}`;
    case "limits":
      return `Caps set to ${xlm(entry.perTxCap)} per payment, ${xlm(entry.dailyCap)} per day`;
    case "agent":
      return `Agent key changed to ${short(entry.agent)}`;
    case "withdrawn":
      return `Withdrew ${xlm(entry.amount)} to ${short(entry.to)}`;
    default:
      return `Event: ${entry.name}`;
  }
}

/** Pull the contract error code out of a simulation or submit error text. */
export function contractErrorCode(message: string): number | undefined {
  const m = /Error\(Contract, #(\d+)\)/.exec(message);
  return m ? Number(m[1]) : undefined;
}
