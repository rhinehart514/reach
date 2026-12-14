/**
 * Every failure an agent can hit is a ReachError: a stable code, a plain explanation,
 * and recovery steps naming the operations that fix it.
 */
export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "INVALID_INPUT"
  | "INVALID_STATE"
  | "CONSTRAINT_VIOLATION"
  | "IDEMPOTENCY_CONFLICT"
  | "DUPLICATE"
  | "PLATFORM_UNSUPPORTED"
  | "PLATFORM_ERROR"
  | "CONFLICT"
  | "INSUFFICIENT_EVIDENCE"
  | "INTERNAL";

export class ReachError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public recovery: string[] = [],
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
  toJSON() {
    return { code: this.code, message: this.message, recovery: this.recovery, details: this.details };
  }
}

export const httpStatus: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  INVALID_STATE: 409,
  CONSTRAINT_VIOLATION: 422,
  IDEMPOTENCY_CONFLICT: 409,
  DUPLICATE: 409,
  PLATFORM_UNSUPPORTED: 501,
  PLATFORM_ERROR: 502,
  CONFLICT: 409,
  INSUFFICIENT_EVIDENCE: 422,
  INTERNAL: 500,
};
