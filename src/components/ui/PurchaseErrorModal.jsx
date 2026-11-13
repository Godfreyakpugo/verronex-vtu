import { useState } from "react";
import { AlertCircle, Check, Copy } from "lucide-react";
import GlassCard from "./GlassCard";

export default function PurchaseErrorModal({ failure, onDismiss }) {
  const [copyStatus, setCopyStatus] = useState("");

  if (!failure) return null;

  async function handleCopyReference() {
    try {
      await navigator.clipboard.writeText(failure.reference);
      setCopyStatus("Reference copied.");
    } catch {
      setCopyStatus("Copy failed. Select the reference to copy it.");
    }
  }

  return (
    <div className="fixed inset-0 z-9999 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm">
      <GlassCard
        role="dialog"
        aria-modal="true"
        aria-labelledby="purchase-error-title"
        className="w-full max-w-md p-6"
      >
        <div className="mb-5 flex flex-col items-center text-center">
          <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-red-100">
            <AlertCircle className="h-8 w-8 text-red-600" />
          </div>
          <h2 id="purchase-error-title" className="text-xl font-bold">
            {failure.title || "Purchase could not be completed"}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            {failure.message}
          </p>
        </div>

        {failure.reference && (
          <div className="mb-5 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs font-semibold text-slate-500">Reference</p>
            <div className="mt-1 flex items-start justify-between gap-3">
              <p className="min-w-0 break-all text-sm text-slate-800">
                {failure.reference}
              </p>
              <button
                type="button"
                onClick={handleCopyReference}
                aria-label="Copy transaction reference"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
              >
                {copyStatus === "Reference copied." ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                Copy
              </button>
            </div>
            {copyStatus && (
              <p className="mt-1 text-xs text-slate-500" aria-live="polite">
                {copyStatus}
              </p>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={onDismiss}
          className="w-full rounded-xl bg-gradient-to-r from-indigo-600 to-fuchsia-600 py-3 font-semibold text-white transition-opacity hover:opacity-90"
        >
          Dismiss
        </button>
      </GlassCard>
    </div>
  );
}
