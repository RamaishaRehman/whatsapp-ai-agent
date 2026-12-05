// Opens a WhatsApp chat with the reply already typed in the message box. Nothing is sent: you press Send.
// Uses WhatsApp's official click-to-chat links, so there is no ban risk.
import { spawn } from "node:child_process";

/** "+92 300-1234567" or "0092..." -> "923001234567". Returns null if it doesn't look like a number. */
export function normalizePhone(raw) {
  if (!raw) return null;
  let digits = String(raw).replace(/[^\d]/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  return digits.length >= 8 && digits.length <= 15 ? digits : null;
}

export function draftLinks(phone, text) {
  const q = `phone=${phone}&text=${encodeURIComponent(text)}`;
  return {
    app: `whatsapp://send?${q}`, // WhatsApp Desktop
    web: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`, // browser or phone
  };
}

/** Opens the draft in WhatsApp Desktop (falls back to WhatsApp Web in the browser). */
export function openDraft(phone, text) {
  const { app, web } = draftLinks(phone, text);
  const url = process.env.WHATSAPP_OPEN === "web" ? web : app;
  try {
    const [cmd, args] =
      process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin" ? ["open", [url]]
      : ["xdg-open", [url]];
    spawn(cmd, args, { detached: true, stdio: "ignore" }).unref();
    return true;
  } catch {
    return false;
  }
}
