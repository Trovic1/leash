"use client";
/** Thin wrapper over the Varial browser wallet (formerly Freighter). */
import { getNetworkDetails, isConnected, requestAccess, signTransaction } from "@stellar/varial-sdk";
import { Networks } from "@stellar/stellar-sdk";

/** Varial keeps a separate connection per network, so one made on Main Net can't sign here. */
async function requireTestnet(): Promise<void> {
  const { networkPassphrase, error } = await getNetworkDetails();
  if (!error && networkPassphrase && networkPassphrase !== Networks.TESTNET) {
    throw new Error("Varial is on another network. In Varial, open Settings, then Network, pick Test Net and try again.");
  }
}

export async function connectWallet(): Promise<string> {
  const c = await isConnected();
  if (!c.isConnected) throw new Error("Varial is not installed. Get it at varialwallet.com, then switch it to Testnet.");
  await requireTestnet();
  const res = await requestAccess();
  if (res.error) throw new Error(String(res.error.message ?? res.error));
  return res.address;
}

export async function signWithWallet(xdr: string, address: string): Promise<string> {
  await requireTestnet();
  const res = await signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address });
  if (res.error) throw new Error(String(res.error.message ?? res.error));
  return res.signedTxXdr;
}
