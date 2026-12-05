// Copies text to the clipboard (Windows, macOS, Linux) so you can paste it into WhatsApp.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function copyToClipboard(text) {
  try {
    if (process.platform === "win32") {
      // Go through a UTF-8 file so Urdu text and emoji survive.
      const tmp = path.join(os.tmpdir(), `wa-draft-${process.pid}.txt`);
      fs.writeFileSync(tmp, text, "utf8");
      const r = spawnSync("powershell", ["-NoProfile", "-Command", `Get-Content -Raw -Encoding UTF8 '${tmp}' | Set-Clipboard`]);
      fs.rmSync(tmp, { force: true });
      return r.status === 0;
    }
    const cmd = process.platform === "darwin" ? ["pbcopy", []] : ["xclip", ["-selection", "clipboard"]];
    return spawnSync(cmd[0], cmd[1], { input: text }).status === 0;
  } catch {
    return false;
  }
}
