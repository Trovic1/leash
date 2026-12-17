"use client";
/** Thin wrapper over the Varial browser wallet (formerly Freighter). */
import { isConnected, requestAccess, signTransaction } from "@stellar/varial-sdk";
import { Networks } from "@stellar/stellar-sdk";

export async function connectWallet(): Promise<string> {
  const c = await isConnected();
  if (!c.isConnected) throw new Error("Varial is not installed. Get it at varialwallet.com, then switch it to Testnet.");
  const res = await requestAccess();
  if (res.error) throw new Error(String(res.error.message ?? res.error));
  return res.address;
}

export async function signWithWallet(xdr: string, address: string): Promise<string> {
  const res = await signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address });
  if (res.error) throw new Error(String(res.error.message ?? res.error));
  return res.signedTxXdr;
}
