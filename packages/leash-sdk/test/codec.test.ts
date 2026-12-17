import { describe as group, expect, it } from "vitest";
import { Address, Keypair, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import {
  HoldReason,
  RequestStatus,
  contractErrorCode,
  decodeEvent,
  decodePayResult,
  decodePayees,
  decodeRequest,
  decodeStatus,
  describe,
  ownerArgs,
  stroopsToXlm,
  xlmToStroops,
} from "../src/index.js";

const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const addr = () => Keypair.random().publicKey();
const addrVal = (a: string) => new Address(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const u32 = (n: number) => xdr.ScVal.scvU32(n);
const str = (s: string) => nativeToScVal(s, { type: "string" });

/** Build a contract struct the way Soroban encodes it: a map with sorted symbol keys. */
function struct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: sym(k), val: fields[k] })),
  );
}

group("amounts", () => {
  it("converts XLM to stroops and back", () => {
    expect(xlmToStroops("1")).toBe(10_000_000n);
    expect(xlmToStroops("0.5")).toBe(5_000_000n);
    expect(xlmToStroops("12.3456789")).toBe(123_456_789n);
    expect(xlmToStroops(5)).toBe(50_000_000n);
    expect(stroopsToXlm(15_000_000n)).toBe("1.5");
    expect(stroopsToXlm(10_000_000n)).toBe("1");
    expect(stroopsToXlm(1n)).toBe("0.0000001");
  });
  it("rejects bad amounts", () => {
    expect(() => xlmToStroops("1.12345678")).toThrow();
    expect(() => xlmToStroops("-1")).toThrow();
    expect(() => xlmToStroops("abc")).toThrow();
  });
});

group("pay result", () => {
  it("decodes Paid and Held(id)", () => {
    expect(decodePayResult(xdr.ScVal.scvVec([sym("Paid")]))).toEqual({ kind: "paid" });
    expect(decodePayResult(xdr.ScVal.scvVec([sym("Held"), u64(7n)]))).toEqual({ kind: "held", id: 7n });
  });
});

group("status, request, payees", () => {
  it("decodes the status struct", () => {
    const [o, a, t] = [addr(), addr(), "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"];
    const st = decodeStatus(
      struct({
        owner: addrVal(o),
        agent: addrVal(a),
        token: addrVal(t),
        per_tx_cap: i128(50_000_000n),
        daily_cap: i128(200_000_000n),
        frozen: xdr.ScVal.scvBool(true),
        balance: i128(1_000_000_000n),
        spent_today: i128(30_000_000n),
        strikes_today: u32(3),
        pending: xdr.ScVal.scvVec([u64(1n), u64(2n)]),
      }),
    );
    expect(st).toEqual({
      owner: o,
      agent: a,
      token: t,
      perTxCap: 50_000_000n,
      dailyCap: 200_000_000n,
      frozen: true,
      balance: 1_000_000_000n,
      spentToday: 30_000_000n,
      strikesToday: 3,
      pending: [1n, 2n],
    });
  });

  it("decodes a held request", () => {
    const to = addr();
    const r = decodeRequest(
      struct({
        id: u64(4n),
        to: addrVal(to),
        amount: i128(120_000_000n),
        reason: str("monthly data plan"),
        hold_reason: u32(1),
        status: u32(0),
        created_at: u64(1_766_000_000n),
      }),
    );
    expect(r.id).toBe(4n);
    expect(r.to).toBe(to);
    expect(r.holdReason).toBe(HoldReason.OverPerTxCap);
    expect(r.status).toBe(RequestStatus.Pending);
    expect(r.createdAt.toISOString()).toBe(new Date(1_766_000_000_000).toISOString());
  });

  it("decodes the payee list", () => {
    const p = addr();
    const list = decodePayees(xdr.ScVal.scvVec([struct({ address: addrVal(p), label: str("API shop") })]));
    expect(list).toEqual([{ address: p, label: "API shop" }]);
  });
});

group("diary events", () => {
  it("decodes paid, held and tripped", () => {
    const to = addr();
    const paid = decodeEvent(
      [sym("leash"), sym("paid"), addrVal(to)],
      struct({ amount: i128(10_000_000n), reason: str("1 USDC check") }),
    );
    expect(paid).toEqual({ type: "paid", to, amount: 10_000_000n, reason: "1 USDC check" });
    expect(describe(paid)).toContain('Paid 1 XLM to');

    const held = decodeEvent(
      [sym("leash"), sym("held"), u64(3n)],
      struct({ to: addrVal(to), amount: i128(1n), reason: str("send all"), hold_reason: u32(0) }),
    );
    expect(held).toMatchObject({ type: "held", id: 3n, holdReason: HoldReason.UnknownPayee });
    expect(describe(held)).toContain("unknown payee");

    const tripped = decodeEvent(
      [sym("leash"), sym("tripped")],
      struct({ strikes: u32(3), last_to: addrVal(to), last_reason: str("poison") }),
    );
    expect(tripped).toEqual({ type: "tripped", strikes: 3, lastTo: to, lastReason: "poison" });
    expect(describe({ type: "frozen", byOwner: false })).toBe("Tripwire froze the wallet");
  });

  it("ignores events that are not Leash events", () => {
    expect(decodeEvent([sym("transfer")], xdr.ScVal.scvVoid())).toEqual({ type: "unknown", name: "transfer" });
  });
});

group("owner actions and errors", () => {
  it("encodes owner action arguments", () => {
    expect(ownerArgs({ method: "freeze" })).toEqual([]);
    const [id] = ownerArgs({ method: "approve", id: 9n });
    expect((id as any).type).toBe("scvU64");
    const [a, b] = ownerArgs({ method: "set_limits", perTxCap: 1n, dailyCap: 2n });
    expect((a as any).type).toBe("scvI128");
    expect((b as any).type).toBe("scvI128");
  });

  it("reads contract error codes from RPC messages", () => {
    expect(contractErrorCode("HostError: Error(Contract, #1)\nEvent log...")).toBe(1);
    expect(contractErrorCode("something else")).toBeUndefined();
  });
});

group("factory", () => {
  it("encodes create arguments with a 32-byte salt", async () => {
    const { createArgs, randomSalt, TESTNET_XLM } = await import("../src/index.js");
    const salt = randomSalt();
    expect(salt.length).toBe(32);
    const args = createArgs({ owner: addr(), agent: addr(), token: TESTNET_XLM, perTxCap: 5n, dailyCap: 20n, salt });
    expect(args).toHaveLength(6);
    expect((args[5] as any).type).toBe("scvBytes");
  });
});
