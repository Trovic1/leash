/** Mirrors of the Leash vault contract types, as JavaScript values. */

/** Why a payment was held for the owner (contract enum `HoldReason`). */
export enum HoldReason {
  UnknownPayee = 0,
  OverPerTxCap = 1,
  OverDailyCap = 2,
}

/** Contract enum `RequestStatus`. */
export enum RequestStatus {
  Pending = 0,
  Approved = 1,
  Denied = 2,
}

/** What `pay` did: the money moved, or the payment waits as request `id`. */
export type PayResult = { kind: "paid" } | { kind: "held"; id: bigint };

/** Contract struct `Status`. Amounts are in stroops (1 XLM = 10,000,000). */
export interface VaultStatus {
  owner: string;
  agent: string;
  token: string;
  perTxCap: bigint;
  dailyCap: bigint;
  frozen: boolean;
  balance: bigint;
  spentToday: bigint;
  strikesToday: number;
  pending: bigint[];
}

/** Contract struct `Request`: a held payment. */
export interface HeldRequest {
  id: bigint;
  to: string;
  amount: bigint;
  reason: string;
  holdReason: HoldReason;
  status: RequestStatus;
  createdAt: Date;
}

/** Contract struct `Payee`. */
export interface Payee {
  address: string;
  label: string;
}

/** Contract error codes (contract enum `LeashError`). */
export const LEASH_ERRORS: Record<number, string> = {
  1: "Frozen: the vault refuses all payments until the owner unfreezes it",
  2: "InvalidAmount: amount must be greater than zero",
  3: "InvalidLimits: caps must be greater than zero",
  4: "ReasonTooLong: reason is over 200 bytes",
  5: "LabelTooLong: label is over 64 bytes",
  6: "TooManyPayees: the payee list is full (50)",
  7: "TooManyPending: 25 requests already wait for the owner",
  8: "RequestNotFound: no request with that id",
  9: "RequestNotPending: that request was already decided",
  10: "InsufficientBalance: the vault does not hold enough funds",
  11: "OwnerIsAgent: owner and agent must be different keys",
  12: "SelfPayment: the vault cannot pay itself",
  13: "PayeeNotFound: that address is not on the payee list",
};

/** One entry of the live diary, decoded from a contract event. */
export type DiaryEntry =
  | { type: "paid"; to: string; amount: bigint; reason: string }
  | { type: "held"; id: bigint; to: string; amount: bigint; reason: string; holdReason: HoldReason }
  | { type: "approved"; id: bigint; to: string; amount: bigint; reason: string }
  | { type: "denied"; id: bigint; reason: string }
  | { type: "frozen"; byOwner: boolean }
  | { type: "unfrozen"; strikesCleared: number }
  | { type: "tripped"; strikes: number; lastTo: string; lastReason: string }
  | { type: "allowed"; payee: string; label: string }
  | { type: "removed"; payee: string }
  | { type: "limits"; perTxCap: bigint; dailyCap: bigint }
  | { type: "agent"; agent: string }
  | { type: "withdrawn"; to: string; amount: bigint }
  | { type: "unknown"; name: string };

export interface DiaryEvent {
  entry: DiaryEntry;
  ledger: number;
  txHash: string;
  at: Date;
}
