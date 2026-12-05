// Vercel function: https://<your-project>.vercel.app/api/webhook
import { waitUntil } from "@vercel/functions";
import { handleVerify, handleIncoming } from "../src/app.js";

export const maxDuration = 60; // seconds; Gemini + WhatsApp calls finish well within this

export function GET(request) {
  return handleVerify(request);
}

export async function POST(request) {
  const { response, work } = await handleIncoming(request);
  waitUntil(work); // keep running after answering Meta
  return response;
}
