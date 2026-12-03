const BASE_URL = "https://avvnl.bijlimitra.com/avvnlmitra";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:161.0) Gecko/20100101 Firefox/161.0";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const { action, kno, otp, session } = req.body || {};
  const clientIp = (req.headers["x-forwarded-for"] || "").split(",")[0].trim();
  const ipHeaders = clientIp ? { "X-Forwarded-For": clientIp, "X-Real-IP": clientIp } : {};

  try {
    // STEP 1: SEND OTP
    if (action === "send_otp") {
      if (!kno || !/^\d{10,15}$/.test(kno.trim())) {
        return res.status(400).json({ ok: false, error: "Kripya sahi 12-digit KNO daalein." });
      }

      const initRes = await fetch(`${BASE_URL}/custumerLoginPage`, {
        headers: {
          "User-Agent": UA,
          "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
          ...ipHeaders,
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
        return res.status(500).json({ ok: false, error: "Portal se session token nahi mila. Dobara try karein." });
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
          ...ipHeaders,
        },
        body: `kno=${encodeURIComponent(kno.trim())}`,
      });

      cookieMap = { ...cookieMap, ...parseSetCookies(otpRes.headers) };
      const otpText = (await otpRes.text()).trim();

      if (otpText.includes("|")) {
        const parts = otpText.split("|");
        const first = (parts[0] || "").trim().toLowerCase();
        const second = (parts[1] || "").trim();

        if (
          first.includes("error") ||
          first.includes("fail") ||
          first.includes("invalid") ||
          second.toLowerCase().includes("wait") ||
          second.toLowerCase().includes("not") ||
          second.length > 25 ||
          !second
        ) {
          return res.status(400).json({
            ok: false,
            error: second || otpText || "OTP nahi bheja ja saka.",
          });
        }

        return res.status(200).json({
          ok: true,
          maskedMobile: second,
          session: { csrfToken, cookies: cookieMap },
        });
      } else {
        return res.status(400).json({
          ok: false,
          error: otpText ? `Portal response: ${otpText}` : "OTP nahi bheja ja saka. Kripya thodi der baad try karein.",
        });
      }
    }

    // STEP 2: VERIFY OTP & GET BILL + PDF
    if (action === "verify_otp") {
      if (!kno || !otp || !session) {
        return res.status(400).json({ ok: false, error: "Session expire ho gaya. Dobara KNO daalein." });
      }

      const { csrfToken } = session;
      let cookieMap = session.cookies;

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
          ...ipHeaders,
        },
        body: `otp=${encodeURIComponent(otp.trim())}&kno=${encodeURIComponent(kno.trim())}`,
      });

      cookieMap = { ...cookieMap, ...parseSetCookies(verifyRes.headers) };
      const verifyText = (await verifyRes.text()).trim();

      if (verifyText !== "VERIFIED") {
        return res.status(400).json({ ok: false, error: "Galat OTP! Kripya sahi OTP daalein." });
      }

      const tokenRes = await fetch(`${BASE_URL}/guestToken`, {
        headers: {
          "User-Agent": UA,
          "X-Requested-With": "XMLHttpRequest",
          "Referer": `${BASE_URL}/custumerLoginPage`,
          "Cookie": serializeCookies(cookieMap),
          ...ipHeaders,
        },
      });
      cookieMap = { ...cookieMap, ...parseSetCookies(tokenRes.headers) };
      const jwt = (await tokenRes.text()).trim().split("|")[1];

      const encRes = await fetch(`${BASE_URL}/encodeKno?kno=${encodeURIComponent(kno.trim())}`, {
        headers: {
          "User-Agent": UA,
          "Referer": `${BASE_URL}/custumerLoginPage`,
          "Cookie": serializeCookies(cookieMap),
          ...ipHeaders,
        },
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
          ...ipHeaders,
        },
      });
      cookieMap = { ...cookieMap, ...parseSetCookies(accRes.headers) };
      const accData = await accRes.json();

      if (!Array.isArray(accData) || accData.length === 0) {
        return res.status(404).json({ ok: false, error: "Is KNO ka bill data nahi mila." });
      }

      const bill = accData[0];

      const pubKeyRes = await fetch(`${BASE_URL}/clientPublicKey`, {
        headers: {
          "User-Agent": UA,
          "Referer": `${BASE_URL}/custumerLoginPage`,
          "Cookie": serializeCookies(cookieMap),
          ...ipHeaders,
        },
      });
      const pubKeyBase64 = (await pubKeyRes.text()).trim();

      const [encAcc, encMonth, encSdo, encTariff, encKnoParam] = await Promise.all([
        clientEncrypt(bill.accno, pubKeyBase64),
        clientEncrypt(bill.billmonth, pubKeyBase64),
        clientEncrypt(bill.sdocode, pubKeyBase64),
        clientEncrypt(bill.tariffcode, pubKeyBase64),
        clientEncrypt(kno.trim(), pubKeyBase64),
      ]);

      const pdfUrl =
        `${BASE_URL}/downloadBillBeforeLogin` +
        `?accountNo=${encodeURIComponent(encAcc)}` +
        `&billMonth=${encodeURIComponent(encMonth)}` +
        `&sdocode=${encodeURIComponent(encSdo)}` +
        `&tariffCode=${encodeURIComponent(encTariff)}` +
        `&kno=${encodeURIComponent(encKnoParam)}`;

      const pdfRes = await fetch(pdfUrl, {
        headers: {
          "User-Agent": UA,
          "Referer": `${BASE_URL}/custumerLoginPage`,
          "Cookie": serializeCookies(cookieMap),
          ...ipHeaders,
        },
      });

      let pdfBase64 = null;
      const contentType = pdfRes.headers.get("content-type") || "";
      if (pdfRes.ok && contentType.includes("pdf")) {
        const pdfBuffer = await pdfRes.arrayBuffer();
        pdfBase64 = Buffer.from(pdfBuffer).toString("base64");
      }

      return res.status(200).json({
        ok: true,
        bill: {
          name: bill.name || "N/A",
          kno: kno.trim(),
          billmonth: bill.billmonth || "N/A",
          amtBeforeDue: bill.amtBeforeDue || "0",
          amtAfterDue: bill.amtAfterDue || "0",
          duedatecash: bill.duedatecash || "N/A",
          address: `${bill.address || ""} ${bill.address2 || ""}`.trim(),
        },
        pdfBase64,
        filename: `AVVNL_Bill_${kno.trim()}_${bill.billmonth}.pdf`,
      });
    }

    return res.status(400).json({ ok: false, error: "Invalid action" });
  } catch (err) {
    return res.status(500).json({ ok: false, error: err.message });
  }
}

// ---------------- ENCRYPTION & HELPERS ----------------
async function clientEncrypt(plainText, spkiBase64) {
  const spkiBytes = Buffer.from(spkiBase64, "base64");
  const rsaKey = await crypto.subtle.importKey("spki", spkiBytes, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const rawAesKey = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await crypto.subtle.importKey("raw", rawAesKey, { name: "AES-GCM" }, false, ["encrypt"]);
  const encodedText = new TextEncoder().encode(String(plainText));
  const sealedBuffer = await crypto.subtle.encrypt({ name: "AES-GCM", iv, tagLength: 128 }, aesKey, encodedText);
  const wrappedKeyBuffer = await crypto.subtle.encrypt({ name: "RSA-OAEP" }, rsaKey, rawAesKey);
  return `v2.${Buffer.from(wrappedKeyBuffer).toString("base64")}.${Buffer.from(iv).toString("hex")}.${Buffer.from(sealedBuffer).toString("base64")}`;
}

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
