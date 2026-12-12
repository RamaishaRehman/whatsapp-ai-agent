// Runs the webhook on your computer for testing: npm run dev, then expose it with ngrok.
import "dotenv/config";
import http from "node:http";
import { handleVerify, handleIncoming, handleCalendly } from "./app.js";

const port = Number(process.env.PORT) || 3000;

http
  .createServer(async (req, res) => {
    const url = `http://localhost:${port}${req.url}`;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const request = new Request(url, {
      method: req.method,
      headers: req.headers,
      body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
    });

    let response;
    if (req.url.startsWith("/api/calendly") && req.method === "POST") response = (await handleCalendly(request)).response;
    else if (!req.url.startsWith("/api/webhook")) response = new Response("WhatsApp assistant is running.");
    else if (req.method === "GET") response = handleVerify(request);
    else if (req.method === "POST") response = (await handleIncoming(request)).response;
    else response = new Response("Method not allowed", { status: 405 });

    res.writeHead(response.status, { "Content-Type": "text/plain" });
    res.end(await response.text());
  })
  .listen(port, () => {
    console.log(`Webhook running at http://localhost:${port}/api/webhook`);
    console.log("Expose it with: npx ngrok http " + port);
  });
