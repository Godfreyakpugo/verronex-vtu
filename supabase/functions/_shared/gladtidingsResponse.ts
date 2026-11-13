type JsonRecord = Record<string, unknown>;

const SUCCESS_STATUSES = new Set([
  "success",
  "successful",
  "complete",
  "completed",
]);

const FAILURE_STATUSES = new Set([
  "failed",
  "fail",
  "failure",
  "error",
  "rejected",
  "declined",
  "unsuccessful",
  "not successful",
  "invalid",
  "cancelled",
  "canceled",
  "not found",
]);

const NONFINAL_STATUSES = new Set([
  "pending",
  "processing",
  "in progress",
  "queued",
  "initiated",
  "accepted",
]);

const AMBIGUOUS_HTTP_FAILURES = new Set([408, 409, 425, 429, 499]);

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function normalizeGladtidingsBaseUrl(value: string | undefined): string | null {
  const baseUrl = value?.trim().replace(/\/+$/, "");
  if (!baseUrl) return null;

  try {
    const parsed = new URL(baseUrl);
    const isLocalHttp = parsed.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !isLocalHttp) return null;
    return baseUrl;
  } catch {
    return null;
  }
}

function getStatusRecords(value: unknown): JsonRecord[] {
  if (!isRecord(value)) return [];

  const records: JsonRecord[] = [];
  const queue: Array<{ record: JsonRecord; depth: number }> = [
    { record: value, depth: 0 },
  ];

  while (queue.length) {
    const { record, depth } = queue.shift()!;
    records.push(record);
    if (depth >= 4) continue;

    for (const key of ["data", "result", "response", "responseBody", "transaction"]) {
      const nested = record[key];
      if (isRecord(nested)) queue.push({ record: nested, depth: depth + 1 });
      if (Array.isArray(nested)) {
        for (const item of nested.slice(0, 3)) {
          if (isRecord(item)) queue.push({ record: item, depth: depth + 1 });
        }
      }
    }
  }
  return records;
}

export function getGladtidingsStatus(value: unknown): string | null {
  const statuses: string[] = [];
  for (const record of getStatusRecords(value)) {
    for (const key of ["Status", "status"]) {
      const status = record[key];
      if (typeof status === "string" && status.trim()) {
        statuses.push(status.trim().toLowerCase().replace(/[\s_-]+/g, " "));
      }
    }
  }

  if (statuses.length === 0) return null;
  const categories = new Set(
    statuses.map((status) =>
      SUCCESS_STATUSES.has(status)
        ? "success"
        : FAILURE_STATUSES.has(status)
          ? "failure"
          : NONFINAL_STATUSES.has(status)
            ? "pending"
            : "unknown"
    ),
  );

  // Conflicting status fields are ambiguous; keep the transaction pending
  // instead of completing or refunding based on one field in isolation.
  return categories.size === 1 ? statuses[0] : null;
}

export function isGladtidingsSuccess(status: string | null): boolean {
  return status !== null && SUCCESS_STATUSES.has(status);
}

export function isGladtidingsFailure(status: string | null): boolean {
  return status !== null && FAILURE_STATUSES.has(status);
}

export function hasGladtidingsExplicitError(value: unknown): boolean {
  for (const record of getStatusRecords(value)) {
    if (record.success === false || record.requestSuccessful === false) return true;

    for (const key of ["error", "errors"]) {
      const error = record[key];
      if (typeof error === "string" && error.trim()) return true;
      if (Array.isArray(error) && error.length > 0) return true;
      if (isRecord(error) && Object.keys(error).length > 0) return true;
    }

    for (const key of ["message", "detail", "description"]) {
      const text = record[key];
      if (
        typeof text === "string" &&
        /^(?:error|failed|failure|invalid|unauthori[sz]ed|forbidden|insufficient|rejected|denied)\b/i.test(text.trim())
      ) {
        return true;
      }
    }
  }
  return false;
}

export function isDefinitiveGladtidingsHttpFailure(status: number): boolean {
  return status >= 400 && status < 500 && !AMBIGUOUS_HTTP_FAILURES.has(status);
}

function collectText(value: unknown, depth = 0): string[] {
  if (depth > 5 || value == null) return [];
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) {
    return value.flatMap((item) => collectText(item, depth + 1));
  }
  if (isRecord(value)) {
    return Object.values(value).flatMap((item) => collectText(item, depth + 1));
  }
  return [];
}

export function getGladtidingsInsufficientFundsReason(
  provider: unknown,
  rawBody = "",
): string | null {
  const pattern =
    /(?:insufficient|not enough)\b.{0,50}\b(?:funds?|balance|credit)|\b(?:funds?|balance|credit)\b.{0,50}\b(?:insufficient|not enough)/i;
  return (
    [...collectText(provider), rawBody]
      .find((text) => pattern.test(text))
      ?.trim()
      .slice(0, 500) ?? null
  );
}

export function getGladtidingsFailureReason(
  provider: unknown,
  httpStatus: number | null,
): string {
  for (const record of getStatusRecords(provider)) {
    for (const key of ["api_response", "message", "error", "detail", "description"]) {
      const reason = record[key];
      if (typeof reason === "string" && reason.trim()) {
        return reason.trim().slice(0, 500);
      }
    }
  }

  return httpStatus === null
    ? "Gladtidings rejected the request"
    : `Gladtidings rejected the request (HTTP ${httpStatus})`;
}
