import fs from "node:fs";

export function loadProfile(file = "profile.json") {
  const profile = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!profile.me?.name) throw new Error(`${file}: "me.name" is required`);
  return profile;
}
