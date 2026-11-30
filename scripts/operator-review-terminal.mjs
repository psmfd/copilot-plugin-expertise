import { randomBytes } from "node:crypto";

// Escape literal backslashes as well as controls so the display stays reversible.
function safe(value) {
  return String(value).replace(/[\\\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, (char) =>
    char === "\\" ? "\\\\" : `\\u{${char.codePointAt(0).toString(16)}}`
  );
}

function* reviewLines(preview) {
  const { candidate, ...metadata } = preview;
  for (const [name, value] of Object.entries(metadata)) yield `${name}: ${safe(value)}`;
  for (const [name, value] of Object.entries(candidate)) {
    if (name !== "body") yield `${name}: ${safe(Array.isArray(value) ? JSON.stringify(value) : value)}`;
  }
  yield "Markdown body:";
  for (const line of candidate.body.split("\n")) yield safe(line);
}

// The host supplies only the verified controlling terminal.
export function runOperatorReview(store, terminal) {
  const receipts = store.pendingReceipts();
  if (receipts.length === 0) {
    terminal.write("No pending records available for this reviewer.\n");
    return "cancelled";
  }
  terminal.write("Pending receipts:\n" + receipts.map((id) => `  ${safe(id)}\n`).join(""));
  const selection = terminal.read("Enter one receipt to review, or press Enter to cancel: ");
  if (!selection) return "cancelled";
  const preview = store.preview(selection);
  if (!preview) return "fresh-review-required";

  // Account for characters occupying two terminal columns.
  const width = Math.max(8, Math.floor((terminal.columns - 4) / 2));
  const rows = Math.max(4, terminal.rows - 5);
  let lines = 0;
  for (const line of reviewLines(preview)) {
    const characters = Array.from(line);
    for (let offset = 0; offset < Math.max(1, characters.length); offset += width) {
      if (lines === rows) {
        if (terminal.read("Enter next to continue, or press Enter to cancel: ") !== "next") return "cancelled";
        lines = 0;
      }
      terminal.write(`  | ${characters.slice(offset, offset + width).join("")}\n`);
      lines += 1;
    }
  }

  const challenge = randomBytes(4).toString("hex");
  const answer = terminal.read(`Enter approve ${challenge} or reject ${challenge}. Press Enter to cancel: `);
  if (answer === `approve ${challenge}`) return store.decide(preview, "approved");
  if (answer === `reject ${challenge}`) return store.decide(preview, "rejected");
  return "cancelled";
}
