const { TEMPLATES, render, clean } = require("./smsTemplates");

class SmsError extends Error {
  constructor(message, { retryable = false } = {}) {
    super(message);
    this.name = "SmsError";
    this.retryable = retryable; // true only for network trouble, timeouts, 429 and 5xx
  }
}

const env = (k, d = "") => (process.env[k] === undefined || process.env[k] === "" ? d : process.env[k]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const providerName = () => env("SMS_PROVIDER", "console").toLowerCase();

// Indian mobile numbers: providers want either 10 digits (Fast2SMS) or +91XXXXXXXXXX (Twilio)
const tenDigits = (phone) => {
  const d = String(phone || "").replace(/\D/g, "");
  if (/^[6-9]\d{9}$/.test(d)) return d;
  if (/^91[6-9]\d{9}$/.test(d)) return d.slice(2);
  return null;
};
const toE164 = (phone) => (tenDigits(phone) ? "+91" + tenDigits(phone) : null);

async function call(url, options) {
  const ms = parseInt(env("SMS_TIMEOUT_MS", "8000"), 10);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const raw = await res.text();
    let data = null;
    try { data = JSON.parse(raw); } catch { /* not JSON */ }
    return { status: res.status, data, raw };
  } catch (err) {
    throw new SmsError(err.name === "AbortError" ? `Provider did not answer within ${ms} ms` : `Could not reach the SMS provider (${err.cause?.code || err.message})`, { retryable: true });
  } finally {
    clearTimeout(timer);
  }
}
const transient = (status) => status >= 500 || status === 429;

// ---------------- providers ----------------
const providers = {
  // Development default: nothing is sent, the text is just printed
  async console({ phone, text }) {
    if (env("SMS_CONSOLE_QUIET") !== "1") console.log(`[SMS:console] to ${phone}: ${text}`);
    return { status: "logged", messageId: "console" };
  },

  // https://www.fast2sms.com  (route q = free text, testing only | dlt = approved templates | dlt_manual = full text + template id)
  async fast2sms({ phone, template, vars, text }) {
    const key = env("FAST2SMS_API_KEY");
    if (!key) throw new SmsError("FAST2SMS_API_KEY is not set");
    const number = tenDigits(phone);
    if (!number) throw new SmsError("Not a valid Indian mobile number");
    const route = env("FAST2SMS_ROUTE", "q");

    const body = { route, numbers: number };
    if (route === "q") {
      body.message = text;
    } else if (route === "dlt") {
      const ids = safeJson(env("FAST2SMS_MESSAGE_IDS", "{}"));
      if (!env("FAST2SMS_SENDER_ID")) throw new SmsError("FAST2SMS_SENDER_ID is not set");
      if (!ids[template]) throw new SmsError(`No Fast2SMS Message ID configured for "${template}" (FAST2SMS_MESSAGE_IDS)`);
      body.sender_id = env("FAST2SMS_SENDER_ID");
      body.message = String(ids[template]);
      if (vars.length) body.variables_values = vars.map(clean).join("|");
    } else if (route === "dlt_manual") {
      const ids = safeJson(env("FAST2SMS_TEMPLATE_IDS", "{}"));
      if (!env("FAST2SMS_SENDER_ID") || !env("FAST2SMS_ENTITY_ID")) throw new SmsError("FAST2SMS_SENDER_ID and FAST2SMS_ENTITY_ID are required for dlt_manual");
      if (!ids[template]) throw new SmsError(`No DLT template id configured for "${template}" (FAST2SMS_TEMPLATE_IDS)`);
      Object.assign(body, { sender_id: env("FAST2SMS_SENDER_ID"), message: text, entity_id: env("FAST2SMS_ENTITY_ID"), template_id: String(ids[template]) });
    } else {
      throw new SmsError(`Unknown FAST2SMS_ROUTE "${route}" (use q, dlt or dlt_manual)`);
    }

    const { status, data } = await call(env("FAST2SMS_URL", "https://www.fast2sms.com/dev/bulkV2"), {
      method: "POST",
      headers: { authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    // Fast2SMS can answer HTTP 200 with "return": false (e.g. low balance), so the "return" field decides
    if (data && data.return === true) return { status: "sent", messageId: data.request_id };
    const msg = data ? [].concat(data.message || "rejected").join(" ") : `unreadable answer (HTTP ${status})`;
    throw new SmsError(`Fast2SMS ${data?.status_code ?? status}: ${msg}`, { retryable: transient(status) });
  },

  // https://www.twilio.com  (check Twilio's India sender-registration rules before going live)
  async twilio({ phone, text }) {
    const sid = env("TWILIO_ACCOUNT_SID"), token = env("TWILIO_AUTH_TOKEN");
    const from = env("TWILIO_FROM"), service = env("TWILIO_MESSAGING_SERVICE_SID");
    if (!sid || !token || (!from && !service)) throw new SmsError("TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM (or TWILIO_MESSAGING_SERVICE_SID) are required");
    const to = toE164(phone);
    if (!to) throw new SmsError("Not a valid Indian mobile number");

    const form = new URLSearchParams({ To: to, Body: text });
    if (service) form.set("MessagingServiceSid", service);
    else form.set("From", from);

    const { status, data } = await call(`${env("TWILIO_BASE_URL", "https://api.twilio.com")}/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (status >= 200 && status < 300 && data?.sid) return { status: "sent", messageId: data.sid };
    throw new SmsError(`Twilio ${data?.code ?? status}: ${data?.message || "rejected"}`, { retryable: transient(status) });
  },
};

function safeJson(s) {
  try { return JSON.parse(s) || {}; } catch { return {}; }
}

/**
 * Send one templated SMS. Retries once (configurable) on network trouble / 5xx / 429.
 * Resolves {status, provider, messageId, text, attempts} or throws SmsError with .attempts/.provider/.text attached.
 */
async function sendSms({ phone, template, vars = [] }) {
  const name = providerName();
  const text = render(template, vars);
  const attach = (e, attempts) => Object.assign(e, { attempts, provider: name, text });
  if (!text) throw attach(new SmsError(`Unknown SMS template "${template}"`), 0);
  if (!providers[name]) throw attach(new SmsError(`Unknown SMS_PROVIDER "${name}" (use console, fast2sms or twilio)`), 0);

  const max = 1 + Math.max(0, parseInt(env("SMS_RETRIES", "1"), 10));
  for (let attempt = 1; attempt <= max; attempt++) {
    try {
      const r = await providers[name]({ phone, template, vars, text });
      return { ...r, provider: name, text, attempts: attempt };
    } catch (e) {
      const err = e instanceof SmsError ? e : new SmsError(e.message);
      if (!err.retryable || attempt === max) throw attach(err, attempt);
      await sleep(parseInt(env("SMS_RETRY_DELAY_MS", "500"), 10));
    }
  }
}

// For the admin screen: which provider is active and is it set up?
function providerInfo() {
  const name = providerName();
  if (name === "console") return { name, ready: true, detail: "Development mode: messages are only logged, nothing is sent." };
  if (name === "fast2sms") {
    const route = env("FAST2SMS_ROUTE", "q");
    const ready = !!env("FAST2SMS_API_KEY") && (route === "q" || !!env("FAST2SMS_SENDER_ID"));
    return { name, ready, detail: `Fast2SMS, route "${route}"${route === "q" ? " (quick route: for testing, use dlt for real use)" : ""}${ready ? "" : ". Not fully configured." }` };
  }
  if (name === "twilio") {
    const ready = !!(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && (env("TWILIO_FROM") || env("TWILIO_MESSAGING_SERVICE_SID")));
    return { name, ready, detail: `Twilio${ready ? "" : ". Not fully configured."}` };
  }
  return { name, ready: false, detail: `Unknown SMS_PROVIDER "${name}"` };
}

module.exports = { sendSms, providerInfo, SmsError, tenDigits, toE164, TEMPLATES };
