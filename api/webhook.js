const BASE_URL = "https://avvnl.bijlimitra.com/avvnlmitra";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:161.0) Gecko/20100101 Firefox/161.0";

// Temporary memory session (OTP 1-2 minute ke andar verify karne ke liye)
const SESSIONS = new Map();

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).send("AVVNL Telegram Bot is running on Vercel Mumbai!");
  }

  try {
    const update = req.body;
    await handleUpdate(update, process.env.BOT_TOKEN);
  } catch (err) {
    console.error("Error:", err);
  }

  return res.status(200).send("OK");
}

// ---------------- TELEGRAM HANDLER ----------------
async function handleUpdate(update, token) {
  if (update.callback_query) {
    const cb = update.callback_query;
    const chatId = cb.message.chat.id;
    await answerCallback(token, cb.id);

    if (cb.data === "bill_download") {
      SESSIONS.set(chatId, { step: "WAIT_KNO" });
      await sendMessage(token, chatId, "🔢 Kripya apna **12-digit KNO** enter karein:");
    }
    return;
  }

  if (!update.message || !update.message.text) return;
  const chatId = update.message.chat.id;
  const text = update.message.text.trim();

  if (text.toLowerCase() === "/start" || text.toLowerCase() === "hi" || text.toLowerCase() === "hello") {
    SESSIONS.delete(chatId);
    await sendMenu(token, chatId);
    return;
  }

  const session = SESSIONS.get(chatId);
  if (!session) {
    await sendMenu(token, chatId);
    return;
  }

  // STEP 1: KNO -> Send OTP
  if (session.step === "WAIT_KNO") {
    if (!/^\d{10,15}$/.test(text)) {
      await sendMessage(token, chatId, "❌ Galat KNO. Kripya sahi **12-digit KNO** bhejein:");
      return;
    }

    await sendMessage(token, chatId, "⏳ OTP bheja ja raha hai, kripya pratiksha karein...");

    try {
      const initRes = await fetch(`${BASE_URL}/custumerLoginPage`, {
        headers: {
          "User-Agent": UA,
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      });
      let cookieMap = parseSetCookies(initRes.headers);
      const html = await initRes.text();

      const csrfMatch =
        html.match(/name=['"]_csrf['"][^>]*content=['"]([^'"]+)['"]/i) ||
        html.match(/content=['"]([^'"]+)['"][^>]*name=['"]_csrf['"]/i) ||
        html.match(/name=['"]_csrf['"][^>]*value=['"]([^'"]+)['"]/i) ||
        html.match(/value=['"]([^'"]+)['"][^>]*name=['"]_csrf['"]/i) ||
        html.match(/csrf[^a-zA-Z0-9]{1,20}([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);

      if (!csrfMatch) {
        const preview = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 200);
        await sendMessage(token, chatId, `⚠️ Token nahi mila.\nStatus: ${initRes.status}\nResponse: ${preview}`);
        return;
      }
      const csrfToken = csrfMatch[1];

      const otpRes = await fetch(`${BASE_URL}/sendBillDownloadOtp`, {
        method: "POST",
        headers: {
          "User-Agent": UA,
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-CSRF-TOKEN": csrfToken,
          "X-Requested-With": "XMLHttpRequest",
          "Referer": `${BASE_URL}/custumerLoginPage`,
          "Origin": "https://avvnl.bijlimitra.com",
          "Cookie": serializeCookies(cookieMap),
        },
        body: `kno=${encodeURIComponent(text)}`,
      });

      cookieMap = { ...cookieMap, ...parseSetCookies(otpRes.headers) };
      const otpText = (await otpRes.text()).trim();

      if (otpText.includes("|")) {
        const maskedMobile = otpText.split("|")[1] || "Registered Mobile";
        SESSIONS.set(chatId, {
          step: "WAIT_OTP",
          kno: text,
          csrfToken,
          cookies: cookieMap,
        });
        await sendMessage(
          token,
          chatId,
          `✅ Mobile **${maskedMobile}** par OTP bhej diya gaya hai.\n\n📩 Kripya apna **OTP** yahan enter karein:`
        );
      } else {
        await sendMessage(token, chatId, `❌ OTP nahi bheja ja saka.\nServer Response: ${otpText}`);
      }
    } catch (e) {
      await sendMessage(token, chatId, `⚠️ Error: ${e.message}`);
    }
    return;
  }

  // STEP 2: OTP -> Verify & Download Bill
  if (session.step === "WAIT_OTP") {
    const otp = text;
    const { kno, csrfToken } = session;
    let cookieMap = session.cookies;

    await sendMessage(token, chatId, "⏳ OTP verify karke bill download kiya ja raha hai...");

    try {
      const verifyRes = await fetch(`${BASE_URL}/verifyBillDownloadOtp`, {
        method: "POST",
        headers: {
          "User-Agent": UA,
          "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
          "X-CSRF-TOKEN": csrfToken,
          "X-Requested-With": "XMLHttpRequest",
          "Referer": `${BASE_URL}/custumerLoginPage`,
          "Origin": "https://avvnl.bijlimitra.com",
          "Cookie": serializeCookies(cookieMap),
        },
        body: `otp=${encodeURIComponent(otp)}&kno=${encodeURIComponent(kno)}`,
      });
      cookieMap = { ...cookieMap, ...parseSetCookies(verifyRes.headers) };
      const verifyText = (await verifyRes.text()).trim();

      if (verifyText !== "VERIFIED") {
        await sendMessage(token, chatId, "❌ Galat OTP! Kripya sahi OTP dobara enter karein ya /start bhejein.");
        return;
      }

      const tokenRes = await fetch(`${BASE_URL}/guestToken`, {
        headers: { "User-Agent": UA, "X-Requested-With": "XMLHttpRequest", "Referer": `${BASE_URL}/custumerLoginPage`, "Cookie": serializeCookies(cookieMap) },
      });
      cookieMap = { ...cookieMap, ...parseSetCookies(tokenRes.headers) };
      const jwt = (await tokenRes.text()).trim().split("|")[1];

      const encRes = await fetch(`${BASE_URL}/encodeKno?kno=${encodeURIComponent(kno)}`, {
        headers: { "User-Agent": UA, "Referer": `${BASE_URL}/custumerLoginPage`, "Cookie": serializeCookies(cookieMap) },
      });
      cookieMap = { ...cookieMap, ...parseSetCookies(encRes.headers) };
      const encodedKno = (await encRes.text()).trim();

      const accRes = await fetch(`${BASE_URL}/v1/accountdetailsByKno/${encodedKno}`, {
        headers: {
          "User-Agent": UA,
          "Authorization": `Bearer ${jwt}`,
          "X-Requested-With": "XMLHttpRequest",
          "Referer": `${BASE_URL}/custumerLoginPage`,
          "Cookie": serializeCookies(cookieMap),
        },
      });
      cookieMap = { ...cookieMap, ...parseSetCookies(accRes.headers) };
      const accData = await accRes.json();

      if (!Array.isArray(accData) || accData.length === 0) {
        await sendMessage(token, chatId, "❌ Is KNO ka bill data nahi mila.");
        SESSIONS.delete(chatId);
        return;
      }

      const bill = accData[0];

      const summary =
        `⚡ **AVVNL Bill Details**\n\n` +
        `👤 **Name:** ${bill.name || "N/A"}\n` +
        `🔢 **KNO:** ${kno}\n` +
        `📅 **Bill Month:** ${bill.billmonth || "N/A"}\n` +
        `💰 **Amount (Before Due):** ₹${bill.amtBeforeDue || "0"}\n` +
        `💰 **Amount (After Due):** ₹${bill.amtAfterDue || "0"}\n` +
        `🗓️ **Due Date:** ${bill.duedatecash || "N/A"}\n` +
        `📍 **Address:** ${bill.address || ""} ${bill.address2 || ""}`;

      await sendMessage(token, chatId, summary);

      const pubKeyRes = await fetch(`${BASE_URL}/clientPublicKey`, {
        headers: { "User-Agent": UA, "Referer": `${BASE_URL}/custumerLoginPage`, "Cookie": serializeCookies(cookieMap) },
      });
      const pubKeyBase64 = (await pubKeyRes.text()).trim();

      const [encAcc, encMonth, encSdo, encTariff, encKnoParam] = await Promise.all([
        clientEncrypt(bill.accno, pubKeyBase64),
        clientEncrypt(bill.billmonth, pubKeyBase64),
        clientEncrypt(bill.sdocode, pubKeyBase64),
        clientEncrypt(bill.tariffcode, pubKeyBase64),
        clientEncrypt(kno, pubKeyBase64),
      ]);

      const pdfUrl =
        `${BASE_URL}/downloadBillBeforeLogin` +
        `?accountNo=${encodeURIComponent(encAcc)}` +
        `&billMonth=${encodeURIComponent(encMonth)}` +
        `&sdocode=${encodeURIComponent(encSdo)}` +
        `&tariffCode=${encodeURIComponent(encTariff)}` +
        `&kno=${encodeURIComponent(encKnoParam)}`;

      const pdfRes = await fetch(pdfUrl, {
        headers: { "User-Agent": UA, "Referer": `${BASE_URL}/custumerLoginPage`, "Cookie": serializeCookies(cookieMap) },
      });

      const contentType = pdfRes.headers.get("content-type") || "";
      if (pdfRes.ok && contentType.includes("pdf")) {
        const pdfBuffer = await pdfRes.arrayBuffer();
        await sendDocument(token, chatId, pdfBuffer, `AVVNL_Bill_${kno}_${bill.billmonth}.pdf`);
      } else {
        await sendMessage(token, chatId, "⚠️ Bill PDF abhi generate nahi ho payi, par upar bill details bhej di gayi hain.");
      }

      SESSIONS.delete(chatId);
    } catch (e) {
      await sendMessage(token, chatId, `⚠️ Error: ${e.message}`);
      SESSIONS.delete(chatId);
    }
  }
}

// ---------------- ENCRYPTION (EXACT PORTAL v2 LOGIC) ----------------
async function clientEncrypt(plainText, spkiBase64) {
  const spkiBytes = Buffer.from(spkiBase64, "base64");
  const rsaKey = await crypto.subtle.importKey(
    "spki",
    spkiBytes,
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["encrypt"]
  );

  const rawAesKey = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const aesKey = await crypto.subtle.importKey("raw", rawAesKey, { name: "AES-GCM" }, false, ["encrypt"]);
  const encodedText = new TextEncoder().encode(String(plainText));

  const sealedBuffer = await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, aesKey, encodedText);
  const wrappedKeyBuffer = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, rsaKey, rawAesKey);

  return `v2.${Buffer.from(wrappedKeyBuffer).toString("base64")}.${Buffer.from(iv).toString("hex")}.${Buffer.from(sealedBuffer).toString("base64")}`;
}

// ---------------- HELPERS ----------------
function parseSetCookies(headers) {
  const map = {};
  const list = headers.getSetCookie ? headers.getSetCookie() : [];
  for (const c of list) {
    const pair = c.split(";")[0];
    const idx = pair.indexOf("=");
    if (idx > 0) map[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
  return map;
}

function serializeCookies(map) {
  return Object.entries(map).map(([k, v]) => `${k}=${v}`).join("; ");
}

// ---------------- TELEGRAM API CALLS ----------------
async function sendMenu(token, chatId) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: "🙏 **AVVNL Bijli Mitra Bot** mein aapka swagat hai!\n\nNiche se koi service chunein:",
      parse_mode: "Markdown",
      reply_markup: {
        inline_keyboard: [[{ text: "📄 Bill Download", callback_data: "bill_download" }]],
      },
    }),
  });
}

async function sendMessage(token, chatId, text) {
  await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: "Markdown" }),
  });
}

async function answerCallback(token, callbackId) {
  await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackId }),
  });
}

async function sendDocument(token, chatId, arrayBuffer, filename) {
  const form = new FormData();
  form.append("chat_id", String(chatId));
  form.append("document", new Blob([arrayBuffer], { type: "application/pdf" }), filename);
  await fetch(`https://api.telegram.org/bot${token}/sendDocument`, {
    method: "POST",
    body: form,
  });
}
