"use client";
import dynamic from "next/dynamic";

/** The Stellar SDK is large, so the page paints first and then loads the part that needs it. */
export const Approval = dynamic(() => import("./Approval").then((m) => m.Approval), {
  ssr: false,
  loading: () => <p role="status" className="py-24 text-center text-soft">Reading this approval from Stellar…</p>,
});
