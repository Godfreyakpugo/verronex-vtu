import { useEffect, useMemo, useRef, useState } from "react";
import {
  Wifi,
  Smartphone,
  Loader2,
  ChevronRight,
  Sun,
  Calendar,
  CalendarDays,
  CalendarRange,
  Sparkles,
  LayoutGrid,
  Clock3,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import supabase from "../../lib/supabaseClient";
import { getTransactionPinStatus } from "../../lib/transactionPin";
import GlassCard from "../../components/ui/GlassCard";
import TransactionConfirmModal from "../../components/ui/TransactionConfirmModal";
import Toast from "../../components/ui/Toast";
import PurchaseErrorModal from "../../components/ui/PurchaseErrorModal";
import PurchaseSuccessModal from "../../components/ui/PurchaseSuccessModal";
import SEO from "../../components/seo/SEO";
import {
  isPurchaseNetworkError,
  PURCHASE_NETWORK_FAILURE_MESSAGE,
} from "../../lib/purchaseErrors";
import {
  isValidNigerianPhone,
  normalizeNigerianPhone,
  normalizeNigerianPhoneOnComplete,
} from "../../lib/nigerianPhone";

const NETWORK_THEME = {
  mtn: { badge: "bg-yellow-400 text-slate-900", initials: "MTN" },
  glo: { badge: "bg-green-500 text-white", initials: "GLO" },
  airtel: { badge: "bg-red-500 text-white", initials: "AIR" },
  "9mobile": { badge: "bg-emerald-600 text-white", initials: "9M" },
  etisalat: { badge: "bg-emerald-600 text-white", initials: "ETI" },
};

const DEFAULT_THEME = { badge: "bg-fuchsia-500 text-white", initials: null };

function getNetworkTheme(network) {
  const key = Object.keys(NETWORK_THEME).find((k) =>
    network?.toLowerCase().includes(k),
  );
  return key ? NETWORK_THEME[key] : DEFAULT_THEME;
}

function getNetworkInitials(network) {
  const theme = getNetworkTheme(network);
  if (theme.initials) return theme.initials;
  return (network || "").slice(0, 3).toUpperCase();
}

const EXCLUDED_PLAN_TYPES = ["talkmore"];

const CATEGORY_META = {
  daily: { label: "Daily", icon: Sun },
  weekly: { label: "Weekly", icon: CalendarDays },
  monthly: { label: "Monthly", icon: Calendar },
  yearly: { label: "Yearly", icon: CalendarRange },
  other: { label: "Other", icon: Sparkles },
};

const CATEGORY_ORDER = ["daily", "weekly", "monthly", "yearly", "other"];

function parseValidityDays(validity) {
  if (!validity) return null;
  const match = validity.match(/(\d+)\s*-?\s*days?\b/i);
  return match ? parseInt(match[1], 10) : null;
}

function parseValidityKeyword(validity) {
  if (!validity) return null;
  const lower = validity.toLowerCase();

  // Explicit annual wording is checked first so "1 year" and "12 months"
  // are never lost to the generic month/day keyword fallbacks. The \b keeps
  // "1 year" from matching inside longer numbers such as "21 year".
  if (/\b1\s*[- ]?\s*year/.test(lower)) return "yearly";
  if (/\b12\s*[- ]?\s*month/.test(lower)) return "yearly";
  if (lower.includes("yearly") || lower.includes("annual")) return "yearly";

  if (lower.includes("daily")) return "daily";
  if (lower.includes("weekly")) return "weekly";
  if (lower.includes("monthly")) return "monthly";
  return null;
}

function getValidityCategory(validity) {
  const days = parseValidityDays(validity);

  // Explicit annual wording wins over any day count, so "1 year" and
  // "12 months" never fall through to the multi-month bucket.
  if (parseValidityKeyword(validity) === "yearly") {
    return "yearly";
  }

  if (days !== null) {
    // 60/90/120-day bundles are long, not annual. They land in "Other"
    // until the plan-type tabs grow a dedicated bucket.
    if (days >= 330 && days <= 400) return "yearly";
    if (days <= 3) return "daily";
    if (days <= 13) return "weekly";
    if (days <= 45) return "monthly";
    return "other";
  }

  return parseValidityKeyword(validity) || "other";
}

function formatNaira(amount) {
  const value = Number(amount) || 0;
  return `₦${value.toLocaleString("en-NG")}`;
}

function PendingModal({ pending, onClose }) {
  if (!pending) return null;

  return (
    <div className="fixed inset-0 z-9999 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
      <GlassCard className="w-full max-w-md p-6">
        <div className="flex flex-col items-center text-center mb-5">
          <div className="w-14 h-14 rounded-full bg-amber-100 flex items-center justify-center mb-3">
            <Clock3 className="w-8 h-8 text-amber-600" />
          </div>
          <h2 className="font-bold text-xl">Request Being Verified</h2>
          <p className="text-slate-600 text-sm mt-1.5">
            Kindly check your balance, or report to admin.
          </p>
        </div>
        {pending.reference && (
          <p className="text-xs text-slate-400 text-center mb-5 break-all">
            Reference: {pending.reference}
          </p>
        )}
        <button
          type="button"
          onClick={onClose}
          className="w-full rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 text-white font-semibold py-3 hover:opacity-90 transition-opacity"
        >
          Alright
        </button>
      </GlassCard>
    </div>
  );
}

async function extractFunctionErrorDetails(error) {
  // supabase-js v2: FunctionsHttpError carries the real message in
  // error.context (a Response) when the edge function returns non-2xx.
  if (error?.context && typeof error.context.json === "function") {
    try {
      const body = await error.context.json();
      return {
        message:
          body?.error ||
          body?.message ||
          error?.message ||
          "Something went wrong. Please try again.",
        reference:
          body?.reference ||
          body?.transactionReference ||
          body?.transaction_ref ||
          body?.transaction?.reference ||
          null,
      };
    } catch {
      // context wasn't JSON (or already consumed) — fall through
    }
  }
  return {
    message: error?.message || "Something went wrong. Please try again.",
    reference: null,
  };
}

function extractProviderReference(provider) {
  if (!provider || typeof provider !== "object") return null;
  const preferred = [
    "reference",
    "ref",
    "ident",
    "transaction_id",
    "transactionId",
    "transaction_ref",
    "order_id",
    "id",
  ];
  for (const key of preferred) {
    const value = provider[key];
    if (value !== undefined && value !== null && value !== "") {
      return String(value);
    }
  }
  for (const [key, value] of Object.entries(provider)) {
    if (/ref|ident|transaction/i.test(key) && value) return String(value);
  }
  return null;
}

export default function BuyData() {
  const { wallet, refreshWallet } = useAuth();

  const [plans, setPlans] = useState([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [selectedNetwork, setSelectedNetwork] = useState(null);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [viewAll, setViewAll] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState(null);

  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneTouched, setPhoneTouched] = useState(false);
  const phoneInputRef = useRef(null);

  // Keep the raw text while typing so a half-entered international prefix
  // ("2", "23", "234") is never rewritten to "0" and the caret never jumps.
  // A complete valid number is canonicalised straight away, so pasting
  // "+234 803 740 8580" snaps to "08037408580"; an incomplete value is
  // normalised on blur instead.
  function handlePhoneChange(e) {
    const input = e.target;
    const raw = input.value;
    const next = normalizeNigerianPhoneOnComplete(raw);

    setPhoneNumber(next);

    if (next === raw) return;

    // Only reached when a whole number was entered and got canonicalised, so
    // the caret belongs at the end for any further typing.
    requestAnimationFrame(() => {
      const el = phoneInputRef.current;
      if (!el) return;
      const len = el.value.length;
      el.setSelectionRange(len, len);
    });
  }

  function handlePhoneBlur() {
    setPhoneTouched(true);
    setPhoneNumber((prev) => normalizeNigerianPhone(prev));
  }

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pinRequired, setPinRequired] = useState(false);
  const [pinError, setPinError] = useState("");
  const [pinErrorCode, setPinErrorCode] = useState(null);
  const [purchasing, setPurchasing] = useState(false);
  // Synchronous in-flight latch. `purchasing` state is only committed on the
  // next render, so it cannot by itself stop a second invocation arriving in
  // the same tick. This reduces duplicate submissions only — it is NOT a
  // substitute for server-side idempotency on the purchase RPC.
  const purchaseInFlightRef = useRef(false);

  const [toast, setToast] = useState(null);
  const [purchaseFailure, setPurchaseFailure] = useState(null);
  const [successReceipt, setSuccessReceipt] = useState(null);
  const [pending, setPending] = useState(null);

  useEffect(() => {
    let ignore = false;

    async function loadPlans() {
      setPlansLoading(true);
      setLoadError("");

      const { data, error } = await supabase
        .from("data_plans")
        .select(
          `
          id,
          network,
          plan_name,
          selling_price,
          validity,
          plan_type
        `,
        )
        .eq("is_active", true)
        .order("network", { ascending: true })
        .order("selling_price", { ascending: true });

      if (ignore) return;

      if (error) {
        setLoadError("Couldn't load data plans. Please refresh and try again.");
        setPlans([]);
      } else {
        setPlans(data || []);
      }
      setPlansLoading(false);
    }

    loadPlans();
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    let ignore = false;
    getTransactionPinStatus()
      .then((status) => {
        if (!ignore) setPinRequired(status?.hasPin === true);
      })
      .catch(() => {
        // The debit RPC remains authoritative. If status is unavailable and
        // this user has a PIN, it returns pin_required and opens the PIN step.
      });
    return () => { ignore = true; };
  }, []);

  // Exclude non-data plan types (e.g. TALKMORE minute bundles) and drop
  // exact duplicates (same network + plan_name + selling_price).
  const dataPlans = useMemo(() => {
    const filtered = plans.filter(
      (plan) =>
        !EXCLUDED_PLAN_TYPES.includes(
          (plan.plan_type || "").trim().toLowerCase(),
        ),
    );

    const seen = new Set();
    const deduped = [];
    for (const plan of filtered) {
      const key = `${plan.network}|${plan.plan_name}|${plan.selling_price}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(plan);
    }
    return deduped;
  }, [plans]);

  const networks = useMemo(() => {
    const seen = [];
    for (const plan of dataPlans) {
      if (plan.network && !seen.includes(plan.network)) seen.push(plan.network);
    }
    return seen;
  }, [dataPlans]);

  const plansForNetwork = useMemo(
    () => dataPlans.filter((plan) => plan.network === selectedNetwork),
    [dataPlans, selectedNetwork],
  );

  const categorizedPlans = useMemo(() => {
    const map = {};
    for (const plan of plansForNetwork) {
      const cat = getValidityCategory(plan.validity);
      if (!map[cat]) map[cat] = [];
      map[cat].push(plan);
    }
    return map;
  }, [plansForNetwork]);

  const availableCategories = useMemo(
    () => CATEGORY_ORDER.filter((cat) => categorizedPlans[cat]?.length > 0),
    [categorizedPlans],
  );

  const visiblePlans = useMemo(() => {
    if (viewAll) return plansForNetwork;
    if (!selectedCategory) return [];
    return categorizedPlans[selectedCategory] || [];
  }, [viewAll, selectedCategory, categorizedPlans, plansForNetwork]);

  const selectedPlan = useMemo(
    () => dataPlans.find((plan) => plan.id === selectedPlanId) || null,
    [dataPlans, selectedPlanId],
  );

  const phoneIsValid = isValidNigerianPhone(phoneNumber);
  const phoneError =
    phoneTouched && phoneNumber && !phoneIsValid
      ? "Enter a valid Nigerian phone number (e.g. 080XXXXXXXX)."
      : "";

  // Wallet is only observed for UX (insufficient-balance hint). The backend
  // remains the authoritative balance check.
  const walletBalance = wallet ? Number(wallet.balance) || 0 : null;
  const insufficientBalance =
    walletBalance !== null &&
    Boolean(selectedPlan) &&
    Number(selectedPlan.selling_price) > walletBalance;

  const canSubmit =
    Boolean(selectedNetwork) &&
    Boolean(selectedPlan) &&
    phoneIsValid &&
    !purchasing &&
    !insufficientBalance;

  function clearMessages() {
    setToast(null);
  }

  function handleSelectNetwork(network) {
    setSelectedNetwork((prev) => (prev === network ? null : network));
    setSelectedCategory(null);
    setViewAll(false);
    setSelectedPlanId(null);
    clearMessages();
  }

  function handleSelectCategory(cat) {
    setSelectedCategory((prev) => (prev === cat ? null : cat));
    setViewAll(false);
    setSelectedPlanId(null);
    clearMessages();
  }

  function handleToggleViewAll() {
    setViewAll((prev) => !prev);
    setSelectedCategory(null);
    setSelectedPlanId(null);
    clearMessages();
  }

  function handleSelectPlan(planId) {
    setSelectedPlanId(planId);
    clearMessages();
  }

  function handleOpenConfirm() {
    setPhoneTouched(true);
    clearMessages();

    if (!selectedNetwork || !selectedPlan) {
      setToast({
        type: "error",
        title: "Cannot proceed",
        message: "Please select a network and a plan.",
      });
      return;
    }
    if (!phoneIsValid) {
      setToast({
        type: "error",
        title: "Invalid phone number",
        message: "Please enter a valid Nigerian phone number.",
      });
      return;
    }
    setConfirmOpen(true);
    setPinError("");
    setPinErrorCode(null);
  }

  async function handleConfirmPurchase(enteredPin) {
    if (!selectedPlan) return;
    if (purchaseInFlightRef.current) return;

    let keepConfirmOpen = false;
    let purchaseRequestError = null;
    let purchaseReference = null;
    purchaseInFlightRef.current = true;
    setPurchasing(true);
    setToast(null);
    setPinError("");
    setPinErrorCode(null);

    const normalizedPhone = normalizeNigerianPhone(phoneNumber);

    try {
      const { data, error } = await supabase.functions.invoke("purchase-data", {
        body: {
          planId: selectedPlan.id,
          phoneNumber: normalizedPhone,
          transactionPin: enteredPin,
        },
      });
      purchaseReference =
        data?.reference || data?.transaction?.reference || null;

      if (error) {
        purchaseRequestError = error;
        const { message, reference } = await extractFunctionErrorDetails(error);
        purchaseReference = reference || purchaseReference;
        throw new Error(message);
      }

      if (data?.error) {
        if (data.pinError) {
          keepConfirmOpen = true;
          setPinError(data.error);
          setPinErrorCode(data.code || null);
          if (data.code === "pin_required") setPinRequired(true);
          return;
        }
        // The edge function sets refunded:true only when refund_purchase
        // actually confirmed the wallet credit. Without saying so, a customer
        // whose money came back sees a bare "purchase failed" and may buy
        // again, double-spending.
        throw new Error(
          data.refunded === true
            ? `${data.error} Your wallet was refunded.`
            : data.error,
        );
      }

      // Unknown provider outcome (e.g. timeout past 32s): the wallet stays
      // debited and the transaction remains pending for verification — never
      // treated as a failure, so the user is not misled or double-charged.
      if (data?.pending) {
        setConfirmOpen(false);
        setPending({
          message:
            data.message ||
            "Your data purchase is being verified and will be confirmed shortly.",
          reference: data.reference,
        });
        refreshWallet();
        return;
      }

      if (data?.success === false) {
        throw new Error(data.error || "Purchase failed. Please try again.");
      }

      // A 2xx response with no recognisable outcome must never be shown as
      // success: the wallet may already be debited. Report it as an unknown
      // result instead. Note this never retries and never refunds — the
      // server-side transaction state is what settles.
      if (!data?.success) {
        throw new Error(
          "We could not confirm the result of this purchase. Please check your transactions before trying again — an unconfirmed purchase is refunded automatically, never charged twice.",
        );
      }

      const providerMessage = data?.provider?.api_response;
      setSuccessReceipt({
        status: "Successful",
        network: selectedNetwork,
        plan: selectedPlan.plan_name,
        phone: normalizedPhone,
        amount: formatNaira(selectedPlan.selling_price),
        reference: data?.reference || "N/A",
        date: new Date().toLocaleString("en-NG", {
          dateStyle: "medium",
          timeStyle: "short",
        }),
        providerRef: extractProviderReference(data?.provider),
        providerResponse: providerMessage,
        summary:
          providerMessage ||
          `${selectedPlan.plan_name} sent to ${normalizedPhone} successfully.`,
      });
      setConfirmOpen(false);
      setSelectedPlanId(null);
      setPhoneNumber("");
      setPhoneTouched(false);
      refreshWallet();
    } catch (err) {
      setConfirmOpen(false);
      const rawError = purchaseRequestError || err;
      console.error("[BuyData] purchase request failed:", rawError);
      // The wallet may already have been debited before the failure —
      // HTTP-level errors include the edge function's 500 raised after
      // start_data_purchase ran. Always re-read the balance so the UI cannot
      // keep showing a pre-debit figure. Refresh only: no auto-retry, no
      // auto-refund from the client.
      refreshWallet();
      const isNetworkFailure = isPurchaseNetworkError(rawError);
      setPurchaseFailure({
        title: isNetworkFailure
          ? "Couldn’t reach the purchase service"
          : "Purchase could not be completed",
        message: isNetworkFailure
          ? PURCHASE_NETWORK_FAILURE_MESSAGE
          : err.message || "Purchase failed. Please check Transactions.",
        reference: purchaseReference || err?.reference || null,
      });
    } finally {
      purchaseInFlightRef.current = false;
      setPurchasing(false);
      if (!keepConfirmOpen) setConfirmOpen(false);
    }
  }

  return (
    <div className="space-y-6 pb-24">
      <SEO title="Buy Data — Verronex VTU" robots="noindex, nofollow" canonical={null} />
      <header>
        <h1 className="text-2xl font-bold bg-gradient-to-r from-indigo-600 to-fuchsia-600 bg-clip-text text-transparent">
          Buy Data
        </h1>
        <p className="text-slate-500 text-sm mt-1">
          Instant data delivery, straight to any Nigerian number.
        </p>
      </header>

      <Toast
        type={toast?.type}
        title={toast?.title}
        message={toast?.message}
        onDismiss={() => setToast(null)}
      />

      <PurchaseErrorModal
        failure={purchaseFailure}
        onDismiss={() => setPurchaseFailure(null)}
      />

      <GlassCard className="p-4 space-y-1">
        {/* Network */}
        <div>
          <label className="block text-sm font-semibold text-slate-700 mb-2">
            Network
          </label>

          {plansLoading ? (
            <div className="flex gap-2">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-[76px] w-[76px] rounded-2xl bg-slate-200 animate-pulse"
                />
              ))}
            </div>
          ) : loadError ? (
            <p className="text-sm text-red-600">{loadError}</p>
          ) : networks.length === 0 ? (
            <p className="text-sm text-slate-500">
              No data plans are available right now.
            </p>
          ) : (
            <div className="flex flex-nowrap gap-2">
              {networks.map((network) => {
                const active = selectedNetwork === network;
                return (
                  <button
                    key={network}
                    type="button"
                    onClick={() => handleSelectNetwork(network)}
                    className={`flex flex-col items-center justify-center gap-1 flex-1 min-w-0 rounded-2xl border-2 px-1 py-2.5 transition-all ${
                      active
                        ? "border-fuchsia-500 bg-gradient-to-br from-indigo-50 to-fuchsia-50 shadow-[0_6px_20px_rgba(236,72,153,0.18)]"
                        : "border-slate-200 bg-white hover:border-fuchsia-300"
                    }`}
                  >
                    <span
                      className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-[11px] shrink-0 ${
                        getNetworkTheme(network).badge
                      }`}
                    >
                      {getNetworkInitials(network)}
                    </span>
                    <span className="w-full max-w-full text-center text-xs font-semibold text-slate-700 truncate">
                      {network}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Phone number */}
        <div className="pt-4">
          <label
            htmlFor="phoneNumber"
            className="block text-sm font-semibold text-slate-700 mb-2"
          >
            Phone Number
          </label>
          <div className="relative">
            <Smartphone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              ref={phoneInputRef}
              id="phoneNumber"
              type="tel"
              inputMode="numeric"
              placeholder="080XXXXXXXX"
              value={phoneNumber}
              onChange={handlePhoneChange}
              onBlur={handlePhoneBlur}
              className={`w-full pl-10 pr-4 py-2.5 rounded-xl border-2 bg-white text-sm outline-none transition-colors ${
                phoneError
                  ? "border-red-300 focus:border-red-400"
                  : "border-slate-200 focus:border-fuchsia-400"
              }`}
            />
          </div>
          {phoneError ? (
            <p className="text-xs text-red-600 mt-1.5">{phoneError}</p>
          ) : (
            <p className="text-xs text-slate-400 mt-1.5">
              Data will be sent to this number.
            </p>
          )}
        </div>

        {/* Category unfold */}
        <div
          className={`grid transition-[grid-template-rows] duration-300 ease-out ${
            selectedNetwork ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
          }`}
        >
          <div className="overflow-hidden">
            {selectedNetwork && (
              <div className="pt-4">
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Plan Type
                </label>
                {/* Full labels, never truncated: text shrinks on thin screens;
                    with 5+ types the icons drop out so words always fit */}
                <div className="flex flex-nowrap gap-1.5">
                  {availableCategories.map((cat) => {
                    const meta = CATEGORY_META[cat];
                    const Icon = meta.icon;
                    const active = selectedCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => handleSelectCategory(cat)}
                        className={`flex flex-1 min-w-0 items-center justify-center gap-1 px-1 py-2 rounded-xl border-2 text-[11px] sm:text-sm font-semibold transition-all ${
                          active
                            ? "bg-gradient-to-r from-indigo-600 to-fuchsia-600 border-transparent text-white"
                            : "bg-white border-slate-200 text-slate-600 hover:border-fuchsia-300"
                        }`}
                      >
                        <Icon
                          className={`${
                            availableCategories.length > 4
                              ? "hidden"
                              : "w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0"
                          }`}
                        />
                        <span className="whitespace-nowrap">{meta.label}</span>
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={handleToggleViewAll}
                  className={`mt-1.5 flex items-center gap-1.5 px-3 py-2 rounded-xl border-2 text-xs sm:text-sm font-semibold transition-all ${
                    viewAll
                      ? "bg-gradient-to-r from-indigo-600 to-fuchsia-600 border-transparent text-white"
                      : "bg-white border-slate-200 text-slate-600 hover:border-fuchsia-300"
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                  View all plans
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Plan grid unfold */}
        <div
          className={`grid transition-[grid-template-rows] duration-300 ease-out ${
            selectedCategory || viewAll ? "grid-rows-[1fr]" : "grid-rows-[0fr]"
          }`}
        >
          <div className="overflow-hidden">
            {(selectedCategory || viewAll) && (
              <div className="pt-4">
                <label className="block text-sm font-semibold text-slate-700 mb-2">
                  Plan
                </label>
                {visiblePlans.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    No plans found in this category.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {visiblePlans.map((plan) => {
                      const active = selectedPlanId === plan.id;
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          onClick={() => handleSelectPlan(plan.id)}
                          className={`text-left rounded-2xl border-2 p-3 transition-all ${
                            active
                              ? "border-fuchsia-500 bg-gradient-to-br from-indigo-50 to-fuchsia-50 shadow-[0_6px_20px_rgba(236,72,153,0.18)]"
                              : "border-slate-200 bg-white hover:border-fuchsia-300"
                          }`}
                        >
                          <p className="font-semibold text-slate-800 text-sm">
                            {plan.plan_name}
                          </p>
                          <p className="text-fuchsia-600 font-bold mt-1">
                            {formatNaira(plan.selling_price)}
                          </p>
                          {plan.validity && (
                            <p className="text-xs text-slate-400 mt-0.5">
                              {plan.validity}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* The purchase action lives in the floating action bar below. */}

      </GlassCard>

      {/* Floating purchase action — stays reachable while scrolling the plan
          list. Positioned fixed against the visual viewport: when the mobile
          keyboard opens the viewport shrinks and the bar rides above it.
          env(safe-area-inset-bottom) keeps it clear of notches/home bars. */}
      <div className="fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(env(safe-area-inset-bottom),0.75rem)] lg:left-64 lg:px-6 pointer-events-none">
        <GlassCard
          className={`mx-auto max-w-4xl w-full px-4 py-3 sm:px-5 pointer-events-auto transition-all duration-200 ${
            selectedPlan ? "shadow-[0_14px_40px_rgba(236,72,153,0.22)]" : "opacity-80"
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              {selectedPlan ? (
                <>
                  <p className="text-sm font-semibold text-slate-800 truncate">
                    {selectedNetwork} • {selectedPlan.plan_name}
                  </p>
                  <div className="flex items-center gap-2 min-w-0">
                    <p
                      className={`text-sm font-bold ${
                        insufficientBalance
                          ? "text-red-600"
                          : "text-fuchsia-600"
                      }`}
                    >
                      {formatNaira(selectedPlan.selling_price)}
                    </p>
                    {insufficientBalance && (
                      <span className="text-[11px] font-medium text-red-600 truncate">
                        Insufficient wallet balance
                      </span>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-sm text-slate-500">
                  Select a data plan to continue
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleOpenConfirm}
              className="shrink-0 flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-fuchsia-600 text-white text-sm font-semibold px-5 py-2.5 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed hover:opacity-90"
            >
              {purchasing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Processing...
                </>
              ) : (
                <>
                  <Wifi className="w-4 h-4" />
                  Buy Data
                  <ChevronRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </GlassCard>
      </div>

      {confirmOpen && <TransactionConfirmModal
        open
        title="Confirm Data Purchase"
        details={
          selectedPlan
            ? `Network: ${selectedNetwork}\nPlan: ${
                selectedPlan.plan_name
              }\nPrice: ${formatNaira(
                selectedPlan.selling_price,
              )}\nPhone: ${normalizeNigerianPhone(
                phoneNumber,
              )}\n\nThis amount will be deducted from your wallet.`
            : ""
        }
        pinRequired={pinRequired}
        pinError={pinError}
        pinErrorCode={pinErrorCode}
        onClearPinError={() => { setPinError(""); setPinErrorCode(null); }}
        loading={purchasing}
        onConfirm={handleConfirmPurchase}
        onCancel={() => !purchasing && setConfirmOpen(false)}
      />}

      <PurchaseSuccessModal
        receipt={successReceipt}
        onClose={() => setSuccessReceipt(null)}
      />

      <PendingModal pending={pending} onClose={() => setPending(null)} />
    </div>
  );
}
