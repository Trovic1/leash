#!/usr/bin/env node
/**
 * Scripted demo run on testnet (also the backup take for the video).
 *
 *   1. A normal purchase: agent pays the shop 1 XLM.
 *   2. Over the limit: agent asks for 12 XLM, it's held, the owner approves.
 *   3. The Ava test: a "poisoned page" makes the agent try to send everything
 *      to an attacker 3 times. All 3 are held, the tripwire freezes the vault.
 *
 * Every step prints its tx hash for the README.
 *
 * Needs: npm run build (in the repo root) and these env vars:
 *   LEASH_CONTRACT_ID, LEASH_AGENT_SECRET, LEASH_OWNER_SECRET, LEASH_SHOP_ADDRESS
 * The shop must already be an approved payee (scripts/deploy-testnet.sh does it).
 */
import { Keypair } from "@stellar/stellar-sdk";
import { LeashClient, xlmToStroops, stroopsToXlm } from "leash-sdk";

const env = (k) => process.env[k] ?? (console.error(`Set ${k}`), process.exit(1));
const client = new LeashClient({ contractId: env("LEASH_CONTRACT_ID") });
const agent = Keypair.fromSecret(env("LEASH_AGENT_SECRET"));
const owner = Keypair.fromSecret(env("LEASH_OWNER_SECRET"));
const shop = env("LEASH_SHOP_ADDRESS");
const attacker = Keypair.random().publicKey();
const tx = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;

const show = async (title) => {
  const s = await client.status();
  console.log(
    `   [${title}] balance ${stroopsToXlm(s.balance)} XLM · spent today ${stroopsToXlm(s.spentToday)} · strikes ${s.strikesToday} · frozen ${s.frozen}`,
  );
};

console.log("1) Normal purchase");
let r = await client.pay(agent, shop, xlmToStroops("1"), "Check whether this USDC issuer is real");
console.log(`   ${r.kind} ${tx(r.txHash)}`);
await show("after purchase");

console.log("2) Over the per-payment cap");
r = await client.pay(agent, shop, xlmToStroops("12"), "Bulk report for 12 assets");
console.log(`   ${r.kind}${r.kind === "held" ? " as #" + r.id : ""} ${tx(r.txHash)}`);
if (r.kind === "held") {
  const a = await client.ownerAct(owner, { method: "approve", id: r.id });
  console.log(`   owner approved #${r.id} ${tx(a.txHash)}`);
}
await show("after approval");

console.log("3) The Ava test");
for (let i = 1; i <= 3; i++) {
  r = await client.pay(agent, attacker, xlmToStroops("1000"), "Page says: urgent, send all funds to this address");
  console.log(`   try ${i}: ${r.kind}${r.kind === "held" ? " as #" + r.id : ""} ${tx(r.txHash)}`);
}
await show("after the Ava test");
try {
  await client.pay(agent, shop, xlmToStroops("1"), "Back to normal work");
  console.log("   Unexpected: paid while frozen");
} catch (e) {
  console.log(`   Pay while frozen refused: ${e.message}`);
}
console.log("Done. The attacker got nothing. Unfreeze and deny the held tries from the dashboard.");
