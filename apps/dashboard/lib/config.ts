import { TESTNET } from "leash-sdk";

export const RPC = process.env.NEXT_PUBLIC_LEASH_RPC_URL || TESTNET.rpcUrl;
export const FACTORY = process.env.NEXT_PUBLIC_LEASH_FACTORY_ID || "";
export const DEMO_VAULT = process.env.NEXT_PUBLIC_LEASH_CONTRACT_ID || "";
export const EXPLORER = "https://stellar.expert/explorer/testnet";

export const short = (a: string) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "");
/** "12:12 AM" today, "18 Dec, 12:12 AM" on any other day. */
export const when = (d: Date) => {
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (d.toDateString() === new Date().toDateString()) return time;
  return `${d.toLocaleDateString(undefined, { day: "numeric", month: "short" })}, ${time}`;
};
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const isContractId = (s: string) => /^C[A-Z2-7]{55}$/.test(s);

/** The real testnet run of scripts/demo.mjs, 18 Dec 2026. */
export const DEMO_RUN = {
  paid: "54071bebeeadefce578ffed6997fecad067e2cda035cf7a4ee3fe4d286f6f7c2",
  held: "47e16a3ac7fcd12c720b96ed58f07072593cf78d09c7001c2b47e26474abe331",
  approved: "6301df89a18e76aa40e219c40e0d453b2f50d7bd4671494cea8ca6f6678baa76",
  tries: [
    "d1e34a8b66bd28f83005bb2b29ebe2e52f705c52358342019eae474d69ce2409",
    "9ce7f7d821fa275afd25d4b64e036221375181d94ab3c17103e13adb073d8434",
    "1b78b576891372bcf82d169c276926661ccee75083e48e9c03a11ffdb46562b1",
  ],
};
