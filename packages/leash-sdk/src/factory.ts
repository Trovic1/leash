/** LeashFactoryClient: create a new vault in one owner-signed transaction. */
import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { arg } from "./codec.js";
import { TESTNET } from "./client.js";

export interface CreateLeashParams {
  owner: string;
  agent: string;
  /** Token contract id; testnet native XLM is `TESTNET_XLM`. */
  token: string;
  perTxCap: bigint;
  dailyCap: bigint;
  /** 32 random bytes; any value works, it only makes the address unique. */
  salt?: Uint8Array;
}

/** Stellar Asset Contract id of native XLM on testnet. */
export const TESTNET_XLM = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export function randomSalt(): Uint8Array {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  return b;
}

export function createArgs(p: CreateLeashParams & { salt: Uint8Array }): xdr.ScVal[] {
  return [
    arg.address(p.owner),
    arg.address(p.agent),
    arg.address(p.token),
    arg.i128(p.perTxCap),
    arg.i128(p.dailyCap),
    nativeToScVal(p.salt, { type: "bytes" }),
  ];
}

export class LeashFactoryClient {
  readonly server: rpc.Server;
  readonly networkPassphrase: string;
  private contract: Contract;

  constructor(readonly factoryId: string, rpcUrl = TESTNET.rpcUrl, networkPassphrase = TESTNET.networkPassphrase) {
    this.server = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
    this.networkPassphrase = networkPassphrase;
    this.contract = new Contract(factoryId);
  }

  /**
   * Build the owner's `create` transaction. Returns the XDR to sign and the
   * address the new vault will have.
   */
  async buildCreateTx(p: CreateLeashParams): Promise<{ xdr: string; vault: string }> {
    const salt = p.salt ?? randomSalt();
    const vault = await this.predict(p.owner, salt);
    const account = await this.server.getAccount(p.owner);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.networkPassphrase })
      .addOperation(this.contract.call("create", ...createArgs({ ...p, salt })))
      .setTimeout(60)
      .build();
    const prepared = await this.server.prepareTransaction(tx);
    return { xdr: prepared.toXDR(), vault };
  }

  async predict(owner: string, salt: Uint8Array): Promise<string> {
    return scValToNative(await this.read("predict", [arg.address(owner), nativeToScVal(salt, { type: "bytes" })]));
  }

  async leashesOf(owner: string): Promise<string[]> {
    return scValToNative(await this.read("leashes_of", [arg.address(owner)]));
  }

  /** Send a signed `create` transaction. */
  async submit(signedXdr: string): Promise<string> {
    const tx = TransactionBuilder.fromXDR(signedXdr, this.networkPassphrase) as Transaction;
    const sent = await this.server.sendTransaction(tx);
    if (sent.status === "ERROR") throw new Error(`Create rejected (${sent.hash})`);
    const final = await this.server.pollTransaction(sent.hash, { attempts: 30 });
    if (final.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
      throw new Error(`Create ${sent.hash} ended as ${final.status}`);
    }
    return sent.hash;
  }

  private async read(method: string, args: xdr.ScVal[]): Promise<xdr.ScVal> {
    const account = new Account(Keypair.random().publicKey(), "0");
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: this.networkPassphrase })
      .addOperation(this.contract.call(method, ...args))
      .setTimeout(30)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
    return (sim as rpc.Api.SimulateTransactionSuccessResponse).result!.retval;
  }
}
