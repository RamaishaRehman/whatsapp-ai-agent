import fs from "node:fs";
import { normalizePhone } from "./whatsappLink.js";

/**
 * Loads your profile. On Vercel, set PROFILE_JSON (the whole profile.json content) so your
 * contacts' names and numbers never have to be in the GitHub repo.
 */
export function loadProfile(file = "profile.json") {
  const raw = process.env.PROFILE_JSON || fs.readFileSync(file, "utf8");
  const profile = JSON.parse(raw);
  if (!profile.me?.name) throw new Error(`profile: "me.name" is required`);
  profile.contacts ??= [];
  return profile;
}

/** Finds a contact by phone number (preferred) or by name. */
export function findContact(profile, { phone, name } = {}) {
  const p = normalizePhone(phone);
  return (
    (p && profile.contacts.find((c) => normalizePhone(c.phone) === p)) ||
    (name && profile.contacts.find((c) => c.name.toLowerCase() === String(name).toLowerCase())) ||
    null
  );
}
