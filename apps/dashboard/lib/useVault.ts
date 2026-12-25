"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DiaryEvent, HeldRequest, LeashClient, Payee, VaultStatus } from "leash-sdk";
import { RPC, errText, isContractId } from "./config";
import { withHistory } from "./demoHistory";

export interface VaultData {
  client: LeashClient | null;
  status: VaultStatus | null;
  payees: Payee[];
  pending: HeldRequest[];
  /** Newest first. */
  diary: DiaryEvent[];
  /** True until the first full read of the diary is in. */
  diaryLoading: boolean;
  error: string;
  loading: boolean;
  refresh: () => Promise<void>;
}

/** Reads one vault and polls it every 5 seconds so the diary and inbox feel live. */
export function useVault(vaultId: string, withDetails = true): VaultData {
  const [status, setStatus] = useState<VaultStatus | null>(null);
  const [payees, setPayees] = useState<Payee[]>([]);
  const [pending, setPending] = useState<HeldRequest[]>([]);
  const [events, setEvents] = useState<DiaryEvent[]>([]);
  const [diaryLoading, setDiaryLoading] = useState(true);
  const cursor = useRef<string | undefined>(undefined);
  const reading = useRef<LeashClient | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const client = useMemo(() => (isContractId(vaultId) ? new LeashClient({ contractId: vaultId, rpcUrl: RPC }) : null), [vaultId]);

  const current = useRef(client);
  current.current = client;

  // The first read walks 7 days of ledgers; after that only new events are fetched.
  const readDiary = useCallback(async () => {
    if (!client || reading.current === client) return;
    reading.current = client;
    try {
      const d = await client.diary(undefined, cursor.current);
      if (current.current !== client) return;
      cursor.current = d.cursor;
      if (d.events.length) setEvents((old) => [...old, ...d.events]);
      setDiaryLoading(false);
    } catch {
      // The vault still reads fine without its diary; the next poll tries again.
    } finally {
      if (reading.current === client) reading.current = null;
    }
  }, [client]);

  const refresh = useCallback(async () => {
    if (!client) return;
    readDiary();
    try {
      const s = await client.status();
      if (current.current !== client) return;
      setStatus(s);
      if (withDetails) {
        const [p, reqs] = await Promise.all([client.payees(), Promise.all(s.pending.map((id) => client.request(id)))]);
        if (current.current !== client) return;
        setPayees(p);
        setPending(reqs);
      }
      setError("");
    } catch (e) {
      setError(errText(e));
    } finally {
      setLoading(false);
    }
  }, [client, withDetails, readDiary]);

  useEffect(() => {
    setStatus(null);
    setPayees([]);
    setPending([]);
    setEvents([]);
    setDiaryLoading(true);
    cursor.current = undefined;
    setError("");
    if (!client) return;
    setLoading(true);
    refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
  }, [client, refresh]);

  const diary = useMemo(() => [...withHistory(vaultId, events)].reverse(), [vaultId, events]);

  return { client, status, payees, pending, diary, diaryLoading, error, loading, refresh };
}
