// What a rider reads when a request fails. The server's messages are mostly written for riders already; the ones that are
// not (validation output, protocol errors, crashes, bare status codes) are replaced here, in one place, so every screen
// that shows an ApiRequestError's message is covered. Plain functions, so they are tested on their own.

type ServerError = { code: string; message: string; details?: unknown[] };

const SERVER_DOWN = 'Something went wrong on our side. Please try again in a moment.';
const GENERIC = 'Something went wrong. Please try again.';
const SESSION_ENDED = 'Your session has ended. Please sign in again.';

export const OFFLINE_TEXT = 'No internet connection. Check your connection and try again.';
export const TIMEOUT_TEXT = 'This is taking too long. Check your connection and try again.';

/** Codes whose own message means nothing to a rider. */
const BY_CODE: Record<string, string> = {
  UNAUTHORIZED: SESSION_ENDED, INVALID_TOKEN: SESSION_ENDED, TOKEN_EXPIRED: SESSION_ENDED, INVALID_REFRESH_TOKEN: SESSION_ENDED, REFRESH_TOKEN_REUSED: SESSION_ENDED,
  FORBIDDEN: 'Your account cannot do this.',
  DUPLICATE: 'This is already saved.',
  BAD_REQUEST: GENERIC, IDEMPOTENCY_KEY_REQUIRED: GENERIC, IDEMPOTENCY_KEY_REUSED: GENERIC, INVALID_IDEMPOTENCY_KEY: GENERIC, CSRF_BLOCKED: GENERIC,
  IDEMPOTENCY_IN_PROGRESS: 'This is still being saved. Try again in a moment.',
  RATE_LIMITED: 'Too many tries. Wait a few minutes and try again.',
  UPLOAD_ERROR: 'The file could not be uploaded. Choose it again.', FILE_REQUIRED: 'The file could not be uploaded. Choose it again.',
  UNSUPPORTED_MEDIA_TYPE: 'This type of file is not supported. Choose another one.',
  PAYLOAD_TOO_LARGE: 'This is too large to send. Try a smaller file or fewer stops at a time.',
  UNKNOWN_PRODUCT: 'This plan is not on sale right now.', STORE_DISABLED: 'Purchases are not available right now. Please try again later.',
};

/** Server fields as a rider knows them; the last known part of a path such as "items.3.address.raw" is used. */
const FIELDS: Record<string, string> = {
  address: 'address', raw: 'address', addresses: 'address', trackingId: 'parcel ID', phone: 'phone number', name: 'name', fullName: 'name', email: 'email address',
  code: 'code', password: 'password', newPassword: 'password', currentPassword: 'current password', confirmPassword: 'password',
  note: 'note', serviceDate: 'date', date: 'date', location: 'location on the map', latitude: 'location on the map', longitude: 'location on the map', city: 'city',
};

// Words that only appear in messages written for developers, and shapes such as "address.raw" or "SOME_CODE".
const TECHNICAL = /https?:|localhost|\b(?:api|json|sql|prisma|http|null|undefined|nan|exception|traceback|typeerror|stack|token|header|payload|cursor|regex|pattern|schema|boolean|integer|clientid|request body|resource|validation failed|request failed|network request failed|status code|valid (?:string|number|list|dictionary|datetime)|should (?:have|be|match)|input should|field required|extra inputs|unexpected field)\b|\b[a-z]+(?:\.[a-z]+)+:|\b[A-Z]+_[A-Z_]+\b|[{}<>]/i;

export const isTechnical = (message: string) => !message.trim() || TECHNICAL.test(message);

const sentence = (text: string) => (/[.!?]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

/** "Validation failed" with the fields in `details`, as one sentence about the first field the rider can fix. */
function validationText(error: ServerError): string {
  if (!isTechnical(error.message)) return error.message;
  for (const detail of error.details ?? []) {
    const { path, message } = (detail ?? {}) as { path?: unknown; message?: unknown };
    if (typeof message !== 'string') continue;
    // A rule the server words itself ("Passwords do not match", "Enter a valid phone number").
    if (!isTechnical(message) && message !== 'Required' && message.includes(' ')) return sentence(message);
    const field = typeof path === 'string' ? path.split('.').reverse().map((part) => FIELDS[part]).find(Boolean) : undefined;
    if (field) return `Check the ${field} and try again.`;
  }
  return 'Some details are missing or not right. Check them and try again.';
}

/** The sentence to show for an error answer of the server. */
export function riderMessage(status: number, error: ServerError): string {
  if (error.code === 'VALIDATION_ERROR') return validationText(error);
  // "Too many reset requests for this email…" says more than the general line; keep it.
  if (error.code === 'RATE_LIMITED' && !isTechnical(error.message)) return error.message;
  if (BY_CODE[error.code]) return BY_CODE[error.code];
  if (error.code === 'DUPLICATE_TRACKING_ID' && error.message.startsWith('Some deliveries')) return 'A stop with this parcel ID is already saved.';
  if (!isTechnical(error.message) && error.code !== 'INTERNAL_ERROR') return error.message;
  if (status >= 500) return SERVER_DOWN;
  if (status === 401) return SESSION_ENDED;
  if (status === 404) return 'This is not available. Refresh and try again.';
  if (status === 413) return BY_CODE.PAYLOAD_TOO_LARGE;
  if (status === 429) return BY_CODE.RATE_LIMITED;
  return GENERIC;
}
