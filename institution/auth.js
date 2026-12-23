/**
 * institution/auth.js
 *
 * Signs a teacher in with the email and password created for their institution,
 * then guards the library and mock-test pages behind that session.
 *
 * Accounts are made by hand in the Firebase console. There is no sign-up path:
 * every user in the project was put there deliberately.
 *
 * Firebase is imported on first use rather than at the top of the file, so the
 * panel still validates and explains itself if the CDN is slow or blocked.
 */

const FIREBASE_VERSION = "11.0.2";
const SDK = "https://www.gstatic.com/firebasejs/" + FIREBASE_VERSION;

/* Keys and the plan state are read from /institution/config.json at runtime, so
   changing either never needs a rebuild. The file is public by design: Firebase
   keeps the door shut with security rules, not with a secret key. */
const CONFIG_URL = "/institution/config.json";
let configPromise = null;
/* Distinguishes "the keys are missing" from "the network is down", so the gate
   can tell a teacher which one to fix. */
let configOffline = false;

const text = (value) => (typeof value === "string" ? value.trim() : "");

function config() {
  if (!configPromise) {
    configPromise = fetch(CONFIG_URL, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => {
        configOffline = true;
        return null;
      })
      .then((raw) => {
        if (!raw) return null;
        const firebase = {};
        for (const key of ["apiKey", "authDomain", "projectId", "appId"]) {
          const value = text(raw[key]);
          if (!value || /^PASTE|^<|^YOUR_/i.test(value) || /...your-/.test(value)) return null;
          firebase[key] = value;
        }
        firebase.storageBucket = (text(raw.storageBucket) || firebase.projectId + ".appspot.com");

        const plan = raw.plan && typeof raw.plan === "object" ? raw.plan : {};
        return {
          firebase,
          institution: text((raw.institution || {}).name),
          plan: {
            status: text(plan.status).toLowerCase(),
            expiresOn: text(plan.expiresOn),
            supportEmail: text(plan.supportEmail) || "support@axomexam.in",
          },
        };
      });
  }
  return configPromise;
}

const LOGIN_PATH = "/institution/login.html";
const HOME_PATH = "/institution/";
const SESSION_KEY = "axomexam-session";

const $ = (id) => document.getElementById(id);
const isLoginPage = /\/login\.html$/.test(location.pathname);

/* The pages ship a `data-gate="hold"` attribute on <html> that hides the body
   and paints a spinner, so the library never flashes before the session check.
   `reveal()` is the only way out for a signed-in visitor. */
export function reveal() {
  document.documentElement.removeAttribute("data-gate");
}

/* A signed-out or failed check must not reveal the library and must not spin
   forever. This swaps the spinner for a message and leaves the body hidden. */
function gateFail(text) {
  const root = document.documentElement;
  if (!root.hasAttribute("data-gate")) return;
  root.setAttribute("data-gate", "error");
  root.setAttribute("data-gate-msg", text);
}

let sdkPromise = null;

/* Loads the two Firebase modules we need and returns a small handle. */
function firebase() {
  if (!sdkPromise) {
    sdkPromise = Promise.all([
      config(),
      import(SDK + "/firebase-app.js"),
      import(SDK + "/firebase-auth.js"),
    ]).then(([cfg, appMod, authMod]) => {
      if (!cfg) throw new Error("not-configured");
      const app = appMod.initializeApp(cfg.firebase);
      return { auth: authMod.getAuth(app), mod: authMod };
    });
  }
  return sdkPromise;
}

/* Firebase reports the same failure for a wrong password and an unknown email,
   which is what we want — it stops anyone probing for valid addresses. */
const MESSAGES = {
  "auth/invalid-credential": "That email and password do not match an institution account.",
  "auth/wrong-password": "That email and password do not match an institution account.",
  "auth/user-not-found": "That email and password do not match an institution account.",
  "auth/invalid-email": "That does not look like an email address.",
  "auth/user-disabled": "This account has been switched off. Write to us from your institution email.",
  "auth/too-many-requests": "Too many attempts. Wait a minute, then try again.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
  "auth/operation-not-allowed": "Email sign-in is not switched on for this project yet.",
  "auth/api-key-not-valid": "Sign-in is not configured yet. The site owner needs to paste the Firebase keys.",
};

function say(text) {
  const box = $("err");
  const slot = $("err-text");
  if (!box || !slot) return;
  slot.textContent = text;
  box.classList.add("on");
  const email = $("email");
  if (email) email.setAttribute("aria-invalid", "true");
}

function quiet() {
  const box = $("err");
  if (box) box.classList.remove("on");
  ["email", "pw"].forEach((id) => {
    const el = $(id);
    if (el) el.removeAttribute("aria-invalid");
  });
}

function busy(on) {
  const btn = $("go");
  const tx = $("go-tx");
  if (!btn || !tx) return;
  btn.disabled = on;
  tx.textContent = on ? "Signing in" : "Sign in";
  let sp = btn.querySelector(".spin");
  if (on && !sp) {
    sp = document.createElement("span");
    sp.className = "spin";
    btn.prepend(sp);
  } else if (!on && sp) {
    sp.remove();
  }
}

/* ---------- login page ---------- */

function wireLogin() {
  const eye = $("eye");
  if (eye) {
    eye.addEventListener("click", () => {
      const pw = $("pw");
      const shown = pw.type === "text";
      pw.type = shown ? "password" : "text";
      eye.setAttribute("aria-pressed", String(!shown));
      eye.setAttribute("aria-label", shown ? "Show password" : "Hide password");
      eye.innerHTML = shown ? EYE : EYE_OFF;
      pw.focus();
    });
  }

  ["email", "pw"].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener("input", () => {
      el.removeAttribute("aria-invalid");
      quiet();
    });
  });

  const form = $("f");
  if (!form) return;

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    quiet();

    const email = ($("email").value || "").trim();
    const pw = $("pw").value || "";

    if (!email) { say("Enter your institution email."); $("email").focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { say("That does not look like an email address."); $("email").focus(); return; }
    if (!pw) { say("Enter your password."); $("pw").focus(); return; }

    const cfg = await config();
    if (!cfg) {
      say("Sign-in is not set up yet. Add the keys to institution/config.json.");
      return;
    }

    busy(true);
    try {
      const { auth, mod } = await firebase();
      await mod.setPersistence(auth, mod.browserLocalPersistence);
      await mod.signInWithEmailAndPassword(auth, email, pw);
      try { sessionStorage.setItem(SESSION_KEY, email); } catch (err) {}
      location.replace(HOME_PATH);
    } catch (err) {
      busy(false);
      say(MESSAGES[err && err.code] || "Could not sign you in. Try again in a moment.");
      const pwEl = $("pw");
      if (pwEl) pwEl.select();
    }
  });
}

if (isLoginPage) wireLogin();

/* ---------- expired-plan lock ---------- */

const PLAN_LOCK_ID = "axo-plan-lock";
const PLAN_LOCK_CSS_ID = "axo-plan-lock-css";

/* config.json owns the plan state. Renewing is a config edit: set
   plan.status back to "active", or move plan.expiresOn past today. */
function planClosed(cfg) {
  const plan = cfg.plan || {};
  if (["expired", "inactive", "suspended"].includes(plan.status)) return true;
  const end = Date.parse(plan.expiresOn || "");
  return !Number.isNaN(end) && Date.now() > end;
}

const PLAN_LOCK_STYLES = `
  *,*::before,*::after{box-sizing:border-box}
  .wrap{
    --card:#ffffff;--ink:#0f172a;--soft:#475569;--muted:#64748b;
    --line:#e6e9f2;--wash:#f6f7fb;--sunken:#f8fafc;
    --brand:#4f46e5;--brand-2:#6366f1;--bad:#b42318;--bad-wash:#fef3f2;--bad-line:#f6d5d0;
    position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;
    padding:clamp(16px,4vw,40px);overflow:auto;
    background:
      radial-gradient(1000px 520px at 10% -12%,#eef2ff 0%,rgba(238,242,255,0) 62%),
      radial-gradient(820px 460px at 110% 112%,#fdf2f8 0%,rgba(253,242,248,0) 58%),
      var(--wash);
    color:var(--ink);line-height:1.55;text-align:center;
    font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;
    -webkit-font-smoothing:antialiased;
  }
  .wrap.dark{
    --card:#101a2e;--ink:#e8edf7;--soft:#b6c2d6;--muted:#8fa0bb;
    --line:#22304a;--wash:#070d18;--sunken:#0d1526;
    --brand:#818cf8;--brand-2:#6366f1;--bad:#fca5a5;--bad-wash:#2a1214;--bad-line:#4a2024;
    background:
      radial-gradient(1000px 520px at 10% -12%,rgba(49,46,129,.55) 0%,rgba(49,46,129,0) 62%),
      radial-gradient(820px 460px at 110% 112%,rgba(76,29,60,.45) 0%,rgba(76,29,60,0) 58%),
      var(--wash);
  }
  .card{
    width:min(560px,100%);margin:auto;background:var(--card);border:1px solid var(--line);
    border-radius:22px;padding:clamp(26px,5vw,38px) clamp(20px,5vw,36px) clamp(20px,4vw,26px);
    box-shadow:0 40px 80px -44px rgba(15,23,42,.55),0 2px 6px rgba(15,23,42,.06);
    animation:rise .42s cubic-bezier(.22,1,.36,1) both;
  }
  .card:focus{outline:none}
  @keyframes rise{from{opacity:0;transform:translateY(14px) scale(.985)}to{opacity:1;transform:none}}
  .seal{
    width:62px;height:62px;margin:0 auto 18px;border-radius:20px;display:grid;place-items:center;
    color:var(--bad);background:var(--bad-wash);border:1px solid var(--bad-line);
    box-shadow:0 12px 26px -18px rgba(180,35,24,.85);
  }
  .seal svg{width:27px;height:27px;display:block}
  .tag{
    margin:0 0 10px;font-size:clamp(10px,2.7vw,11.5px);line-height:1.4;font-weight:800;
    letter-spacing:.1em;text-transform:uppercase;color:var(--bad);
  }
  h1{margin:0 0 12px;font-size:clamp(24px,4.4vw,30px);font-weight:800;letter-spacing:-.7px;line-height:1.2}
  .desc{margin:0 auto 22px;max-width:46ch;font-size:15.5px;color:var(--soft)}
  .desc strong{color:var(--ink);font-weight:700}
  .box{
    text-align:left;background:var(--sunken);border:1px solid var(--line);border-radius:16px;
    padding:16px 18px;margin:0 0 20px;
  }
  .box-h{
    margin:0 0 7px;font-size:11px;font-weight:800;letter-spacing:.12em;
    text-transform:uppercase;color:var(--muted);
  }
  .box p{margin:0;font-size:14.5px;color:var(--soft)}
  .box a{color:var(--brand);font-weight:700;text-decoration:none;border-bottom:1.5px solid currentColor}
  .box a:hover{opacity:.8}
  .meta{margin:0 0 16px;font-size:13px;color:var(--muted);word-break:break-word}
  .meta b{color:var(--soft);font-weight:600}
  .out{
    width:100%;padding:14px 18px;border:0;border-radius:14px;cursor:pointer;
    font:inherit;font-size:15px;font-weight:700;color:#fff;
    background:linear-gradient(180deg,var(--brand-2),var(--brand));
    box-shadow:0 14px 26px -16px rgba(79,70,229,.95);
    transition:filter .18s ease,transform .12s ease;
  }
  .out:hover{filter:brightness(1.06)}
  .out:active{transform:translateY(1px)}
  .out:focus-visible{outline:3px solid rgba(99,102,241,.45);outline-offset:2px}
  .out[disabled]{opacity:.65;cursor:progress}
  .foot{margin:16px 0 0;font-size:12px;color:var(--muted);letter-spacing:.01em}
  @media (max-width:420px){.card{border-radius:18px}}
  @media (prefers-reduced-motion:reduce){.card{animation:none}}
`;

const PLAN_LOCK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <rect x="4" y="10.5" width="16" height="10.5" rx="2.6"/><path d="M8 10.5V7.6a4 4 0 0 1 8 0v2.9"/>
  <path d="M12 15v2.4"/></svg>`;

/* Paints the notice over the whole viewport and keeps it there. The library
   behind it is hidden with CSS and inert to the keyboard, so the only things a
   teacher can reach are the support address and Sign out. */
function lockExpiredPlan(user, cfg, signOut) {
  const root = document.documentElement;
  reveal();
  root.classList.add("axo-plan-locked");

  /* The page underneath is paused; its own dialogs must not stack on top. */
  window.alert = () => {};
  window.confirm = () => false;
  window.prompt = () => null;

  const pageCss = document.createElement("style");
  pageCss.id = PLAN_LOCK_CSS_ID;
  pageCss.textContent = [
    "html.axo-plan-locked,html.axo-plan-locked body{overflow:hidden!important}",
    "html.axo-plan-locked body{visibility:visible!important}",
    "html.axo-plan-locked body>*:not(#" + PLAN_LOCK_ID + "){display:none!important}",
    "#" + PLAN_LOCK_ID + "{position:fixed;inset:0;z-index:2147483647}",
  ].join("");
  document.head.appendChild(pageCss);

  const host = document.createElement("div");
  host.id = PLAN_LOCK_ID;
  const shadow = host.attachShadow({ mode: "open" });

  const institution = cfg.institution || "your institution";
  const support = cfg.plan.supportEmail;
  const expiredOn = Date.parse(cfg.plan.expiresOn || "");
  const ended = Number.isNaN(expiredOn)
    ? ""
    : " It ended on " +
      new Date(expiredOn).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) +
      ".";

  shadow.innerHTML =
    "<style>" + PLAN_LOCK_STYLES + "</style>" +
    '<div class="wrap"><section class="card" role="alertdialog" aria-modal="true" tabindex="-1" ' +
    'aria-labelledby="axo-plan-title" aria-describedby="axo-plan-desc">' +
    '<span class="seal">' + PLAN_LOCK_ICON + "</span>" +
    '<p class="tag">Institution access &middot; Plan expired</p>' +
    '<h1 id="axo-plan-title">Your plan has expired</h1>' +
    '<p class="desc" id="axo-plan-desc">The one-month access plan for <strong></strong> has ended.' +
    ended +
    " The question bank, topic PDFs and mock tests stay closed until the plan is renewed.</p>" +
    '<div class="box"><p class="box-h">To restore access</p>' +
    "<p>Write to <a></a> from your institution email address with the institution name " +
    "and a phone number. Access is switched back on as soon as the renewal is confirmed.</p></div>" +
    '<p class="meta">Signed in as <b></b></p>' +
    '<button class="out" type="button">Sign out</button>' +
    '<p class="foot">axomexam.in &middot; Institution portal</p>' +
    "</section></div>";

  const wrap = shadow.querySelector(".wrap");
  const dark = (() => {
    try { return localStorage.getItem("axomexam-theme") === "dark"; } catch (err) { return false; }
  })();
  if (dark) wrap.classList.add("dark");

  shadow.querySelector(".desc strong").textContent = institution;
  shadow.querySelector(".meta b").textContent = user.email || "your account";
  const mail = shadow.querySelector(".box a");
  mail.href =
    "mailto:" + support +
    "?subject=" + encodeURIComponent("Renewal request — " + institution);
  mail.textContent = support;

  const out = shadow.querySelector(".out");
  out.addEventListener("click", async () => {
    out.disabled = true;
    out.textContent = "Signing out";
    await signOut();
  });

  document.body.appendChild(host);
  try { shadow.querySelector(".card").focus({ preventScroll: true }); } catch (err) {}

  /* Nothing on this screen is dismissible. Anything that tries to remove it —
     a stray script, a devtools edit — is undone on the next tick. */
  const hold = () => {
    if (!root.classList.contains("axo-plan-locked")) root.classList.add("axo-plan-locked");
    if (!document.getElementById(PLAN_LOCK_CSS_ID)) document.head.appendChild(pageCss);
    if (!host.isConnected) document.body.appendChild(host);
    if (host.hasAttribute("hidden")) host.removeAttribute("hidden");
    if (host.style.cssText) host.style.cssText = "";
  };
  setInterval(hold, 800);

  /* Keystrokes outside the notice (Esc, shortcuts the page listens for) are
     dropped so the library cannot be driven from behind the notice. */
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.composedPath().includes(host)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true
  );
}

export async function guard() {
  const cfg = await config();
  if (!cfg) {
    gateFail(
      configOffline
        ? "Could not reach the server. Check your connection and reload."
        : "Sign-in is not set up yet."
    );
    return null;
  }

  let auth, mod;
  try {
    ({ auth, mod } = await firebase());
  } catch (err) {
    gateFail("Could not reach the sign-in service. Check your connection and reload.");
    throw err;
  }

  /* Local persistence keeps the teacher signed in across tabs, restarts and
     days off. The session only ends when they press Sign out, so nothing here
     sets an expiry timer. */
  try {
    await mod.setPersistence(auth, mod.browserLocalPersistence);
  } catch (err) {}

  const signOut = async () => {
    try {
      await mod.signOut(auth);
    } catch (err) {}
    location.replace(LOGIN_PATH);
  };

  return new Promise((resolve) => {
    let wired = false;

    /* If the SDK loads but the auth backend never answers, the spinner would
       spin forever. Give it a generous window, then say so. */
    const stall = setTimeout(() => {
      gateFail("Sign-in is taking too long. Check your connection and reload.");
    }, 15000);

    mod.onAuthStateChanged(auth, (user) => {
      clearTimeout(stall);
      if (!user) {
        location.replace(LOGIN_PATH + "?next=" + encodeURIComponent(location.pathname + location.search));
        return;
      }

      /* A closed plan stops the portal at the door: the notice stands in place
         of the library rather than sitting on top of a usable page. */
      if (planClosed(cfg)) {
        if (!document.getElementById(PLAN_LOCK_ID)) lockExpiredPlan(user, cfg, signOut);
        resolve(user);
        return;
      }

      reveal();

      if (!wired) {
        wired = true;
        const out = document.getElementById("axo-signout");
        const who = document.getElementById("axo-who");
        if (who) who.textContent = user.email || "";
        const welUser = document.getElementById("wel-user");
        if (welUser) welUser.textContent = user.email || "";
        if (out) {
          out.hidden = false;
          out.addEventListener("click", async () => {
            out.disabled = true;
            /* signOut clears this browser only. Other devices keep their own
               session because Firebase stores it per device. */
            await signOut();
          });
        }
      }

      resolve(user);
    });
  });
}

/* Reads a protected PDF through the signed-in user's token and hands the bytes
   to the browser as a blob. Firebase never returns a public URL this way, so the
   file cannot be forwarded to someone who is not signed in. */
export async function downloadPdf(storagePath, filename) {
  const [{ auth }, storageMod] = await Promise.all([
    firebase(),
    import(SDK + "/firebase-storage.js"),
  ]);
  if (!auth.currentUser) throw new Error("not signed in");

  const ref = storageMod.ref(storageMod.getStorage(auth.app), storagePath);
  const blob = await storageMod.getBlob(ref);

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename || "axomexam.pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
