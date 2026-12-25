/**
 * LeashClient: talk to one Leash vault over Soroban RPC.
 *
 * - Reads (`status`, `request`, `payees`, `diary`) simulate, so they cost nothing.
 * - The agent pays with `pay(agentKeypair, ...)`: signed locally with its key.
 * - Owner actions (`approve`, `freeze`, ...) are built with `buildOwnerTx` and
 *   signed by a wallet such as Freighter, then sent with `submit`.
 */
import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Transaction,
  TransactionBuilder,
  rpc,
  xdr,
} from "@stellar/stellar-sdk";
import {
  arg,
  byteLength,
  contractErrorCode,
  decodeEvent,
  decodePayResult,
  decodePayees,
  decodeRequest,
  decodeStatus,
} from "./codec.js";
import { DiaryEvent, HeldRequest, LEASH_ERRORS, Payee, PayResult, VaultStatus } from "./types.js";

export const TESTNET = {
  rpcUrl: "https://soroban-testnet.stellar.org",
  networkPassphrase: Networks.TESTNET,
};

export interface LeashClientOptions {
  /** The vault contract id (C...). */
  contractId: string;
  rpcUrl?: string;
  networkPassphrase?: string;
}

/** A transaction that failed inside the contract, with the Leash error name. */
export class LeashError extends Error {
  constructor(public code: number | undefined, raw: string) {
    super(code && LEASH_ERRORS[code] ? LEASH_ERRORS[code] : raw);
    this.name = "LeashError";
  }
}

export type OwnerAction =
  | { method: "approve"; id: bigint }
  | { method: "deny"; id: bigint }
  | { method: "allow"; payee: string; label: string }
  | { method: "remove"; payee: string }
  | { method: "freeze" }
  | { method: "unfreeze" }
  | { method: "set_limits"; perTxCap: bigint; dailyCap: bigint }
  | { method: "set_agent"; agent: string }
  | { method: "withdraw"; to: string; amount: bigint };

export function ownerArgs(action: OwnerAction): xdr.ScVal[] {
  switch (action.method) {
    case "approve":
    case "deny":
      return [arg.u64(action.id)];
    case "allow":
      return [arg.address(action.payee), arg.string(action.label)];
    case "remove":
      return [arg.address(action.payee)];
    case "freeze":
    case "unfreeze":
      return [];
    case "set_limits":
      return [arg.i128(action.perTxCap), arg.i128(action.dailyCap)];
    case "set_agent":
      return [arg.address(action.agent)];
    case "withdraw":
      return [arg.address(action.to), arg.i128(action.amount)];
  }
}

export class LeashClient {
  readonly contractId: string;
  readonly server: rpc.Server;
  readonly networkPassphrase: string;
  private contract: Contract;

  constructor(opts: LeashClientOptions) {
    this.contractId = opts.contractId;
    this.networkPassphrase = opts.networkPassphrase ?? TESTNET.networkPassphrase;
    const url = opts.rpcUrl ?? TESTNET.rpcUrl;
    this.server = new rpc.Server(url, { allowHttp: url.startsWith("http://") });
    this.contract = new Contract(opts.contractId);
  }

  // ---- reads ----------------------------------------------------------------

  async status(): Promise<VaultStatus> {
    return decodeStatus(await this.read("status", []));
  }

  async request(id: bigint | number): Promise<HeldRequest> {
    return decodeRequest(await this.read("request", [arg.u64(id)]));
  }

  async payees(): Promise<Payee[]> {
    return decodePayees(await this.read("payees", []));
  }

  async pendingRequests(): Promise<HeldRequest[]> {
    const st = await this.status();
    return Promise.all(st.pending.map((id) => this.request(id)));
  }

  /**
   * Diary entries from contract events since `startLedger`, or everything the
   * RPC still keeps (about 7 days) when it's left out. Pass the `cursor` back to fetch only newer ones.
   */
  async diary(startLedger?: number, cursor?: string): Promise<{ events: DiaryEvent[]; cursor?: string }> {
    let start = startLedger;
    if (!cursor && !start) {
      const health = await this.server.getHealth();
      // A small margin, so the oldest ledger isn't dropped before the call lands.
      start = health.oldestLedger + 20;
    }
    // RPC scans a limited ledger window per call, so a page can come back
    // empty with a cursor. Follow the cursor until it reaches the latest ledger.
    const events: DiaryEvent[] = [];
    let next = cursor;
    for (let page = 0; page < 30 && events.length < 200; page++) {
      const res = await this.server.getEvents({
        ...(next ? { cursor: next } : { startLedger: start! }),
        filters: [{ type: "contract", contractIds: [this.contractId] }],
        limit: 200,
      } as rpc.Server.GetEventsRequest);
      for (const e of res.events) {
        events.push({
          entry: decodeEvent(e.topic, e.value),
          ledger: e.ledger,
          txHash: e.txHash,
          at: new Date(e.ledgerClosedAt),
        });
      }
      if (!res.cursor || res.cursor === next) break;
      next = res.cursor;
      // A cursor is a TOID: its high 32 bits are the ledger it stopped at.
      if (Number(BigInt(next.split("-")[0]) >> 32n) >= res.latestLedger) break;
    }
    return { events, cursor: next };
  }

  // ---- agent ----------------------------------------------------------------

  /**
   * The agent asks the vault to pay. Returns `paid` with the tx hash, or
   * `held` with the request id the owner must approve.
   */
  async pay(
    agent: Keypair,
    to: string,
    amount: bigint,
    reason: string,
  ): Promise<PayResult & { txHash: string }> {
    if (byteLength(reason) > 200) throw new LeashError(4, "reason too long");
    const tx = await this.buildTx(agent.publicKey(), "pay", [
      arg.address(to),
      arg.i128(amount),
      arg.string(reason),
    ]);
    tx.sign(agent);
    const { returnValue, txHash } = await this.submitSigned(tx);
    return { ...decodePayResult(returnValue!), txHash };
  }

  // ---- owner ----------------------------------------------------------------

  /** Build and prepare an owner transaction; returns XDR for the wallet to sign. */
  async buildOwnerTx(ownerPublicKey: string, action: OwnerAction): Promise<string> {
    const tx = await this.buildTx(ownerPublicKey, action.method, ownerArgs(action));
    return tx.toXDR();
  }

  /** Send a transaction the owner's wallet signed. */
  async submit(signedXdr: string): Promise<{ txHash: string }> {
    const tx = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase) as Transaction;
    const { txHash } = await this.submitSigned(tx);
    return { txHash };
  }

  /** Same as buildOwnerTx + sign + submit, for scripts that hold the owner key. */
  async ownerAct(owner: Keypair, action: OwnerAction): Promise<{ txHash: string }> {
    const tx = await this.buildTx(owner.publicKey(), action.method, ownerArgs(action));
    tx.sign(owner);
    const { txHash } = await this.submitSigned(tx);
    return { txHash };
  }

  // ---- plumbing -------------------------------------------------------------

  private async read(method: string, args: xdr.ScVal[]): Promise<xdr.ScVal> {
    // Any funded or unfunded key works as the source of a simulation.
    const source = Keypair.random().publicKey();
    const account = new Account(source, "0");
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.networkPassphrase })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) {
      throw new LeashError(contractErrorCode(sim.error), sim.error);
    }
    const retval = (sim as rpc.Api.SimulateTransactionSuccessResponse).result?.retval;
    if (!retval) throw new Error(`No result from ${method}`);
    return retval;
  }

  private async buildTx(source: string, method: string, args: xdr.ScVal[]): Promise<Transaction> {
    const account = await this.server.getAccount(source);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.networkPassphrase })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(60)
      .build();
    try {
      return await this.server.prepareTransaction(tx);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new LeashError(contractErrorCode(msg), msg);
    }
  }

  private async submitSigned(tx: Transaction): Promise<{ txHash: string; returnValue?: xdr.ScVal }> {
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR") {
      const detail = JSON.stringify(sent.errorResult ?? null, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
      throw new Error(`Transaction ${sent.hash} rejected: ${detail}`);
    }
    const final = await this.server.pollTransaction(sent.hash, { attempts: 30 });
    if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(`Transaction ${sent.hash} ended as ${final.status}`);
    }
    return { txHash: sent.hash, returnValue: final.returnValue };
  }
}
