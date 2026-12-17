"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { DiaryEvent, HeldRequest, LeashClient, Payee, VaultStatus } from "leash-sdk";
import { RPC, errText, isContractId } from "./config";

export interface VaultData {
  client: LeashClient | null;
  status: VaultStatus | null;
  payees: Payee[];
  pending: HeldRequest[];
  diary: DiaryEvent[];
  error: string;
  loading: boolean;
  refresh: () => Promise<void>;
}

/** Reads one vault and polls it every 5 seconds so the diary and inbox feel live. */
export function useVault(vaultId: string, withDetails = true): VaultData {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [payees, setPayees] = useState<Payee[]>([]);
  const [pending, setPending] = useState<HeldRequest[]>([]);
  const [diary, setDiary] = useState<DiaryEvent[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const client = useMemo(() => (isContractId(vaultId) ? new LeashClient({ contractId: vaultId, rpcUrl: RPC }) : null), [vaultId]);

  const refresh = useCallback(async () => {
    if (!client) return;
    try {
      const [s, d] = await Promise.all([client.status(), client.diary()]);
      setStatus(s);
      setDiary(d.events.slice().reverse());
      if (withDetails) {
        const [p, reqs] = await Promise.all([client.payees(), Promise.all(s.pending.map((id) => client.request(id)))]);
        setPayees(p);
        setPending(reqs);
      }
      setError("");
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [client, withDetails]);

  useEffect(() => {
    setStatus(null);
    setPayees([]);
    setPending([]);
    setDiary([]);
    setError("");
    if (!client) return;
    setLoading(true);
    refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [client, refresh]);

  return { client, status, payees, pending, diary, error, loading, refresh };
}
