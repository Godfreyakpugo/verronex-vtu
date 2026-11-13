export const PURCHASE_NETWORK_FAILURE_MESSAGE =
  "We couldn’t reach the purchase service. No transaction was created. Check Transactions before retrying.";

export function isPurchaseNetworkError(error) {
  if (error?.name === "FunctionsFetchError") return true;

  const message = `${error?.message || ""} ${error?.context?.message || ""}`;
  return /failed to send a request to the edge function|failed to fetch|network request failed|networkerror|load failed/i.test(
    message,
  );
}
