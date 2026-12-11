// Importing this module masks email addresses in every console line of the
// function, so server logs never hold full customer emails.
const EMAIL_RE = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9-]{1})[A-Za-z0-9.-]*\.([A-Za-z]{2,})/g;

export function maskEmailsIn(text: string): string {
  return text.replace(EMAIL_RE, "$1***@$2***.$3");
}

function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return maskEmailsIn(value);
  if (depth > 4 || value === null || typeof value !== "object") return value;
  if (value instanceof Error) {
    const e = new Error(maskEmailsIn(value.message));
    e.name = value.name;
    return e;
  }
  try {
    return JSON.parse(maskEmailsIn(JSON.stringify(value)));
  } catch {
    return value;
  }
}

const g = globalThis as unknown as { __ilrLogsRedacted?: boolean };
if (!g.__ilrLogsRedacted) {
  g.__ilrLogsRedacted = true;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const orig = console[level].bind(console);
    console[level] = (...args: unknown[]) => orig(...args.map((a) => redact(a)));
  }
}
