import fs from "node:fs";
import { normalizePhone } from "./whatsappLink.js";

/**
 * Loads your profile. On Vercel, set PROFILE_JSON (the whole profile.json content) so your
 * contacts' names and numbers never have to be in the GitHub repo.
 */
export function loadProfile(file = "profile.json") {
  let raw = process.env.PROFILE_JSON;
  if (!raw) {
    try {
      raw = fs.readFileSync(file, "utf8");
    } catch {
      throw new Error(`No profile: set PROFILE_JSON or add ${file}`);
    }
  }
  let profile;
  try {
    profile = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Profile is not valid JSON (${process.env.PROFILE_JSON ? "PROFILE_JSON" : file}): ${err.message}`);
  }
  if (profile.business) {
    if (!profile.business.name) throw new Error(`profile: "business.name" is required`);
    profile.me ??= { name: profile.business.name };
  }
  if (!profile.me?.name) throw new Error(`profile: "me.name" (or "business.name" for a sales assistant) is required`);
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
