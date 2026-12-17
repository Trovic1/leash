"use client";
import { ReactNode } from "react";
import { CursorLayer, ToastProvider } from "./motion";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <CursorLayer />
      {children}
    </ToastProvider>
  );
}
