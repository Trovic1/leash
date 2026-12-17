#!/usr/bin/env node
/**
 * leash-mcp: an MCP server that gives any MCP agent (Claude Desktop included)
 * a wallet it can't talk its way out of.
 *
 * Tools: leash_status, leash_pay, leash_check_request, leash_list_payees.
 *
 * Environment:
 *   LEASH_CONTRACT_ID   vault contract id (C...)
 *   LEASH_AGENT_SECRET  the agent's secret key (S...). It can only call `pay`.
 *   LEASH_RPC_URL       optional, defaults to Stellar testnet RPC
 *   LEASH_NETWORK       optional network passphrase, defaults to testnet
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Keypair } from "@stellar/stellar-sdk";
import { HoldReason, LeashClient, RequestStatus, stroopsToXlm, xlmToStroops } from "leash-sdk";
import { z } from "zod";

function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`leash-mcp: set ${name}`);
    process.exit(1);
  }
  return v;
}

const client = new LeashClient({
  contractId: need("LEASH_CONTRACT_ID"),
  rpcUrl: process.env.LEASH_RPC_URL,
  networkPassphrase: process.env.LEASH_NETWORK,
});
const agent = Keypair.fromSecret(need("LEASH_AGENT_SECRET"));

const HOLD_TEXT: Record<HoldReason, string> = {
  [HoldReason.UnknownPayee]: "the payee is not on the approved list",
  [HoldReason.OverPerTxCap]: "it is over the per-payment cap",
  [HoldReason.OverDailyCap]: "it would go over today's cap",
};
const STATUS_TEXT: Record<RequestStatus, string> = {
  [RequestStatus.Pending]: "waiting for the owner",
  [RequestStatus.Approved]: "approved and paid",
  [RequestStatus.Denied]: "denied by the owner",
};

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (e: unknown) => ({ ...text(`Error: ${e instanceof Error ? e.message : String(e)}`), isError: true });

const server = new McpServer({ name: "leash", version: "0.1.0" });

server.registerTool(
  "leash_status",
  {
    description:
      "Show the Leash wallet: balance, per-payment and daily caps, how much is spent today, whether it is frozen, and held requests.",
    inputSchema: {},
  },
  async () => {
    try {
      const s = await client.status();
      return text(
        [
          `Balance: ${stroopsToXlm(s.balance)} XLM`,
          `Caps: ${stroopsToXlm(s.perTxCap)} XLM per payment, ${stroopsToXlm(s.dailyCap)} XLM per day`,
          `Spent today: ${stroopsToXlm(s.spentToday)} XLM`,
          `Frozen: ${s.frozen ? "YES - payments are refused until the owner unfreezes" : "no"}`,
          `Held requests waiting: ${s.pending.length ? s.pending.map((i) => "#" + i).join(", ") : "none"}`,
        ].join("\n"),
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "leash_pay",
  {
    description:
      "Pay from the Leash wallet. Always give a short honest reason. Payments to approved payees inside the caps go through at once; anything else is held for the owner to approve, and repeated tries to unknown addresses freeze the wallet.",
    inputSchema: {
      to: z.string().describe("Stellar address to pay (G... or C...)"),
      amount_xlm: z.string().describe('Amount in XLM, e.g. "1.5"'),
      reason: z.string().max(200).describe("One line on what this buys and why"),
    },
  },
  async ({ to, amount_xlm, reason }) => {
    try {
      const r = await client.pay(agent, to, xlmToStroops(amount_xlm), reason);
      if (r.kind === "paid") {
        return text(`Paid ${amount_xlm} XLM to ${to}. Transaction: ${r.txHash}`);
      }
      const req = await client.request(r.id);
      const status = await client.status();
      return text(
        `Not paid yet: held as request #${r.id} because ${HOLD_TEXT[req.holdReason]}. ` +
          `The owner must approve it. Check later with leash_check_request.` +
          (status.frozen ? " The wallet is now FROZEN after repeated blocked tries." : ""),
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "leash_check_request",
  {
    description: "Check whether a held payment request was approved, denied, or is still waiting.",
    inputSchema: { id: z.number().int().positive().describe("Request id from leash_pay") },
  },
  async ({ id }) => {
    try {
      const r = await client.request(BigInt(id));
      return text(
        `Request #${id}: ${stroopsToXlm(r.amount)} XLM to ${r.to} ("${r.reason}") is ${STATUS_TEXT[r.status]}. ` +
          `It was held because ${HOLD_TEXT[r.holdReason]}.`,
      );
    } catch (e) {
      return fail(e);
    }
  },
);

server.registerTool(
  "leash_list_payees",
  {
    description: "List the addresses the owner approved. Only these can be paid without the owner's approval.",
    inputSchema: {},
  },
  async () => {
    try {
      const list = await client.payees();
      if (!list.length) return text("No approved payees yet.");
      return text(list.map((p) => `${p.label}: ${p.address}`).join("\n"));
    } catch (e) {
      return fail(e);
    }
  },
);

await server.connect(new StdioServerTransport());
