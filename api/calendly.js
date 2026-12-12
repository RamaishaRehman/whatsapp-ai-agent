// Vercel function: https://<your-project>.vercel.app/api/calendly (Calendly booking alerts)
import { waitUntil } from "@vercel/functions";
import { handleCalendly } from "../src/app.js";

export const maxDuration = 30;

export async function POST(request) {
  const { response, work } = await handleCalendly(request);
  waitUntil(work); // send the WhatsApp alert after answering Calendly
  return response;
}
