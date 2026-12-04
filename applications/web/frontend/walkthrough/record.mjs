#!/usr/bin/env node
/**
 * CityPulse walkthrough recorder.
 *
 * Opens the site in Microsoft Edge (or Chrome), shows a visible mouse cursor,
 * and records MP4 clips of every page scrolling from top to bottom:
 *
 *   1. public pages (landing, research, driver app, privacy, terms, ...)
 *   2. per portal: sign up like a new user, sign out, sign in again,
 *      then visit each portal page from the sidebar and scroll it
 *
 * The clips are joined into one 00-full-walkthrough.mp4 at the end.
 *
 *   npm run record            asks for the account details, then records everything
 *   npm run record:public     public pages only, no account needed
 *
 * Options: --base <url>  --browser msedge|chrome  --headed  --dark
 *          --speed <px per second, default 450>  --width 1920 --height 1080
 *
 * Account details are typed in this terminal when the script asks for them.
 * They are only typed into the site's own forms and are never saved to disk.
 */
import { chromium } from "playwright-core";
import ffmpegPath from "ffmpeg-static";
import { spawn } from "node:child_process";
import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

/* ---------- settings ---------- */

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2));
const BASE = String(args.base ?? "https://499-ab-frontend.vercel.app").replace(/\/$/, "");
/** The Render API sleeps when idle; it is woken up before the signed-in part. */
const API = String(args.api ?? "https://four99-b6wg.onrender.com").replace(/\/$/, "");
const WIDTH = Number(args.width ?? 1920);
const HEIGHT = Number(args.height ?? 1080);
const SPEED = Number(args.speed ?? 450);
const FPS = 30;

const PUBLIC_PAGES = [
  ["home", "/"],
  ["research", "/research"],
  // /driver-app is left out: signed out, it redirects to /login
  ["privacy", "/privacy"],
  ["terms", "/terms"],
  ["forgot-password", "/forgot-password"],
];
/** Shown on their own only when no sign-up / sign-in flow records them. */
const AUTH_PAGES = [
  ["login", "/login"],
  ["signup", "/signup"],
];

const PORTALS = {
  owner: {
    title: "Parking-owner portal",
    signupCard: "owner",
    home: "/owner",
    pages: [
      ["owner-dashboard", "/owner"],
      ["owner-lot-map", "/owner/map"],
      ["owner-register-lot", "/owner/spaces/new"],
      ["owner-cameras", "/owner/cameras"],
      ["owner-revenue", "/owner/revenue"],
      ["owner-settings", "/owner/settings"],
      ["owner-profile", "/owner/profile"],
    ],
  },
  authority: {
    title: "Traffic-authority command center",
    signupCard: "authority",
    home: "/command-center",
    pages: [
      ["command-center", "/command-center"],
      ["command-center-zones", "/command-center/zones"],
      ["command-center-enforcement", "/command-center/enforcement"],
      ["command-center-analytics", "/command-center/analytics"],
      ["command-center-profile", "/command-center/profile"],
    ],
  },
  admin: {
    title: "Admin portal (sign-in only; admin accounts cannot sign up)",
    signupCard: null,
    home: "/admin",
    pages: [["admin", "/admin"]],
  },
};

/* ---------- small helpers ---------- */

function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const key = list[i].replace(/^--/, "");
    const next = list[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      out[key] = next;
      i++;
    } else out[key] = true;
  }
  return out;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}`;
};

const PASSWORD_RULES = [
  [(v) => v.length >= 8, "8+ characters"],
  [(v) => /[A-Z]/.test(v), "an uppercase letter"],
  [(v) => /[a-z]/.test(v), "a lowercase letter"],
  [(v) => /[0-9]/.test(v), "a number"],
  [(v) => /[!@#$%^&*(),.?":{}|<>_\-+=/[\]\\';`~]/.test(v), "a symbol"],
];
const passwordProblems = (v) => PASSWORD_RULES.filter(([ok]) => !ok(v)).map(([, label]) => label);

/** Same rule as lib/auth/phone.ts: 11 digits, 013–019. */
function normalizePhone(raw) {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("880")) digits = `0${digits.slice(3)}`;
  return /^01[3-9]\d{8}$/.test(digits) ? digits : null;
}

/* ---------- terminal prompts ---------- */

function ask(question, { hidden = false, fallback = "" } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    let muted = false;
    if (hidden) {
      rl._writeToOutput = (text) => {
        if (!muted) return rl.output.write(text);
        if (text.startsWith(question)) rl.output.write(question + "*".repeat(rl.line.length));
        else if (/^[\r\n]+$/.test(text)) rl.output.write(text);
        else rl.output.write("*".repeat(text.length));
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim() || fallback);
    });
    muted = true;
  });
}

async function askYesNo(question, defaultYes) {
  const answer = (await ask(`${question} ${defaultYes ? "[Y/n]" : "[y/N]"} `)).toLowerCase();
  if (!answer) return defaultYes;
  return answer.startsWith("y");
}

async function askPassword(label, validate) {
  for (;;) {
    const value = await ask(`  ${label}: `, { hidden: true });
    if (!validate) return value;
    const problems = passwordProblems(value);
    if (problems.length === 0) return value;
    console.log(`    The site needs ${problems.join(", ")}. Try again.`);
  }
}

async function askAccount(key) {
  const portal = PORTALS[key];
  console.log(`\n${portal.title}`);
  if (!(await askYesNo("  Record it?", key !== "admin"))) return null;

  const create = portal.signupCard ? await askYesNo("  Create a new account first (sign-up video)?", true) : false;
  const account = { key, create, ...portal };
  if (create) {
    account.fullName = await ask("  Full name: ");
    while (!account.fullName) account.fullName = await ask("  Full name (required): ");
  }
  account.email = await ask("  Email: ");
  while (!/^\S+@\S+\.\S+$/.test(account.email)) account.email = await ask("  Email (e.g. name@example.com): ");
  if (create) {
    let phone = null;
    while (!phone) phone = normalizePhone(await ask("  Mobile number (11 digits, 013–019): "));
    account.phone = phone;
    for (;;) {
      account.password = await askPassword("Password (8+ chars, A–Z, a–z, 0–9, symbol)", true);
      const confirm = await askPassword("Confirm password", false);
      if (confirm === account.password) break;
      console.log("    Passwords did not match. Try again.");
    }
  } else {
    account.password = await askPassword("Password", false);
  }
  return account;
}

/* ---------- video recording (CDP screencast -> ffmpeg H.264) ---------- */

class Recorder {
  constructor(page) {
    this.page = page;
    this.written = 0;
    this.paused = false;
    this.stderr = "";
  }

  async start(file) {
    this.file = file;
    this.ffmpeg = spawn(
      ffmpegPath,
      [
        "-hide_banner", "-loglevel", "error", "-y",
        "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", String(FPS), "-i", "pipe:0",
        "-vf", `scale=${WIDTH}:${HEIGHT}:force_original_aspect_ratio=decrease,pad=${WIDTH}:${HEIGHT}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
        "-c:v", "libx264", "-preset", "fast", "-crf", "18", "-r", String(FPS),
        "-movflags", "+faststart", file,
      ],
      { stdio: ["pipe", "ignore", "pipe"] },
    );
    this.ffmpeg.stderr.on("data", (d) => (this.stderr += d));
    this.ffmpeg.stdin.on("error", () => {});
    this.closed = new Promise((resolve) => this.ffmpeg.on("close", resolve));

    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on("Page.screencastFrame", ({ data, sessionId }) => {
      this.last = Buffer.from(data, "base64");
      if (this.t0 === undefined) this.t0 = performance.now();
      this.cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
    });
    await this.cdp.send("Page.startScreencast", {
      format: "jpeg", quality: 92, maxWidth: WIDTH, maxHeight: HEIGHT, everyNthFrame: 1,
    });
    // a page that is not changing sends no frame, so nudge one paint
    await this.page.evaluate(() => {
      const dot = document.createElement("div");
      dot.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none";
      document.body.appendChild(dot);
      setTimeout(() => dot.remove(), 120);
    }).catch(() => {});
    this.timer = setInterval(() => this.pump(), 8);
  }

  /** Writes the latest frame as often as needed to keep real time at FPS. */
  pump() {
    if (this.paused || !this.last || this.t0 === undefined) return;
    const due = Math.floor(((performance.now() - this.t0) / 1000) * FPS);
    while (this.written < due) {
      this.ffmpeg.stdin.write(this.last);
      this.written++;
    }
  }

  /** Stops the clock (e.g. while the API answers) so the video skips the wait. */
  pause() {
    if (this.paused) return;
    this.pump();
    this.paused = true;
    this.pausedAt = performance.now();
  }

  resume() {
    if (!this.paused) return;
    if (this.t0 !== undefined) this.t0 += performance.now() - this.pausedAt;
    this.paused = false;
  }

  async stop() {
    this.resume();
    this.pump();
    clearInterval(this.timer);
    await this.cdp.send("Page.stopScreencast").catch(() => {});
    await this.cdp.detach().catch(() => {});
    if (this.written === 0) {
      this.ffmpeg.kill();
      await this.closed;
      await rm(this.file, { force: true });
      return null;
    }
    this.ffmpeg.stdin.end();
    const code = await this.closed;
    if (code !== 0) throw new Error(`ffmpeg failed for ${this.file}: ${this.stderr}`);
    return { file: this.file, seconds: this.written / FPS };
  }
}

/** Waits for `work`; if it takes longer than `graceMs`, the recording skips the rest of the wait. */
async function patiently(rec, work, graceMs = 2500) {
  const timer = setTimeout(() => rec.pause(), graceMs);
  try {
    return await work;
  } finally {
    clearTimeout(timer);
    rec.resume();
  }
}

/* ---------- acting like a person ---------- */

/** A drawn cursor (headless screen captures have none) with a ripple on click. */
const CURSOR_SCRIPT = `(() => {
  if (window.top !== window) return;
  const KEY = "__walkthrough_cursor";
  let cursor = null;
  const ensure = () => {
    if (cursor && cursor.isConnected) return cursor;
    if (!document.body) return null;
    cursor = document.createElement("div");
    cursor.setAttribute("aria-hidden", "true");
    cursor.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24"><path d="M5 3 L5 19.5 L9.3 15.4 L12.3 21.8 L15 20.6 L12.1 14.3 L18 14.3 Z" fill="#101828" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    cursor.style.cssText = "position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;display:none;margin:-3px 0 0 -5px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35))";
    document.body.appendChild(cursor);
    return cursor;
  };
  const place = (x, y) => {
    const c = ensure();
    if (!c) return;
    c.style.display = "block";
    c.style.left = x + "px";
    c.style.top = y + "px";
  };
  addEventListener("mousemove", (e) => {
    place(e.clientX, e.clientY);
    try { sessionStorage.setItem(KEY, JSON.stringify([e.clientX, e.clientY])); } catch {}
  }, true);
  addEventListener("mousedown", (e) => {
    const ring = document.createElement("div");
    ring.style.cssText = "position:fixed;width:38px;height:38px;border-radius:50%;z-index:2147483646;pointer-events:none;" +
      "background:rgba(20,211,168,.28);border:2px solid rgba(20,211,168,.95);transform:scale(.35);opacity:1;" +
      "transition:transform .5s ease-out,opacity .5s ease-out;left:" + (e.clientX - 19) + "px;top:" + (e.clientY - 19) + "px";
    document.body.appendChild(ring);
    requestAnimationFrame(() => requestAnimationFrame(() => { ring.style.transform = "scale(1.35)"; ring.style.opacity = "0"; }));
    setTimeout(() => ring.remove(), 600);
  }, true);
  const restore = () => {
    try { const p = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (p) place(p[0], p[1]); } catch {}
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", restore); else restore();
})();`;

async function pointAt(page, locator) {
  await locator.waitFor({ state: "visible", timeout: 30_000 });
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error("Element has no position on screen");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 28 });
  await sleep(220);
}

async function click(page, locator) {
  await pointAt(page, locator);
  await page.mouse.down();
  await sleep(80);
  await page.mouse.up();
  await sleep(350);
}

async function typeInto(page, locator, text, delay = 55) {
  await click(page, locator);
  await page.keyboard.type(text, { delay });
  await sleep(300);
}

/** Lets data, maps and entrance animations finish before a page is filmed. */
async function settle(page) {
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => {});
  // skeleton blocks (tiny "live" dots also pulse, so they are ignored)
  await page
    .waitForFunction(
      () =>
        ![...document.querySelectorAll(".animate-pulse")].some((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 16 && r.height > 8;
        }),
      null,
      { timeout: 90_000, polling: 250 },
    )
    .catch(() => console.log("    (some placeholders were still loading)"));
  await page.evaluate(() => document.fonts?.ready).catch(() => {});
  await sleep(1200);
}

/** Smoothly scrolls the page (or its main scrolling panel) from top to bottom. */
async function scrollThrough(page) {
  return page.evaluate(async (speed) => {
    const pick = () => {
      const doc = document.scrollingElement || document.documentElement;
      if (doc.scrollHeight - doc.clientHeight > 40) return doc;
      let best = null;
      let room = 40;
      for (const el of document.querySelectorAll("body *")) {
        const overflow = getComputedStyle(el).overflowY;
        if (overflow !== "auto" && overflow !== "scroll") continue;
        const extra = el.scrollHeight - el.clientHeight;
        if (extra > room && el.clientHeight > innerHeight * 0.45) {
          best = el;
          room = extra;
        }
      }
      return best;
    };
    const el = pick();
    if (!el) return 0;
    const html = document.documentElement;
    const before = [el.style.scrollBehavior, html.style.scrollBehavior];
    el.style.scrollBehavior = "auto";
    html.style.scrollBehavior = "auto";
    el.scrollTop = 0;

    let pos = 0;
    const start = performance.now();
    let last = start;
    let atBottomSince = null;
    while (performance.now() - start < 240_000) {
      await new Promise(requestAnimationFrame);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const max = el.scrollHeight - el.clientHeight;
      if (pos >= max - 1) {
        // give lazy sections a moment to grow the page before stopping
        atBottomSince ??= now;
        if (now - atBottomSince > 1200) break;
        continue;
      }
      atBottomSince = null;
      const rampUp = Math.min(1, (now - start) / 700);
      const easeOut = Math.max(0.2, Math.min(1, (max - pos) / 320));
      pos = Math.min(max, pos + speed * rampUp * easeOut * dt);
      el.scrollTop = pos;
    }
    el.style.scrollBehavior = before[0];
    html.style.scrollBehavior = before[1];
    return Math.round(el.scrollHeight);
  }, SPEED);
}

async function filmPage(page) {
  await sleep(1400);
  await scrollThrough(page);
  await sleep(1600);
}

/* ---------- sign up / sign in / sign out ---------- */

function errorAlert(page) {
  return page.locator('[role="alert"]:not(#__next-route-announcer__)').filter({ hasText: /\S/ }).first();
}

/** Clicks submit and waits for `arrived(url)` or an error message from the form. */
async function submit(page, rec, button, arrived) {
  await click(page, button);
  const outcome = await patiently(
    rec,
    Promise.race([
      page.waitForURL(arrived, { timeout: 150_000 }).then(() => "ok", () => "timeout"),
      errorAlert(page).waitFor({ state: "visible", timeout: 150_000 }).then(() => "error", () => "timeout"),
    ]),
  );
  if (outcome === "error") {
    await sleep(2000); // keep the message on screen in the clip
    throw new Error(`The site said: ${(await errorAlert(page).innerText()).trim()}`);
  }
  if (outcome === "timeout") throw new Error("The site did not respond in time");
  await patiently(rec, settle(page));
}

const isAt = (prefix) => (url) => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`);

async function signUp(page, rec, account) {
  await click(page, page.locator('a[href="/signup"]').filter({ visible: true }).first());
  await patiently(rec, page.waitForURL(isAt("/signup")).then(() => settle(page)));

  await click(page, page.locator(`label:has(input[name="role"][value="${account.signupCard}"])`));
  await sleep(500);
  await click(page, page.getByRole("button", { name: "Continue" }));
  await page.locator('input[name="full_name"]').waitFor({ state: "visible" });
  await sleep(600);

  await typeInto(page, page.locator('input[name="full_name"]'), account.fullName);
  await typeInto(page, page.locator('input[name="email"]'), account.email, 40);
  await typeInto(page, page.locator('input[name="phone"]'), account.phone, 70);
  await typeInto(page, page.locator('input[name="password"]'), account.password, 70);
  await typeInto(page, page.locator('input[name="confirm_password"]'), account.password, 70);
  await sleep(700);

  await submit(page, rec, page.getByRole("button", { name: /Create account/ }), isAt(account.home));
  await sleep(2500);
}

async function signOut(page, rec) {
  await click(page, page.locator('button[aria-label^="Account menu for"]').filter({ visible: true }).first());
  await sleep(900);
  await click(page, page.getByRole("menuitem", { name: /Sign out/ }));
  await patiently(rec, page.waitForURL(isAt("/login"), { timeout: 60_000 }).then(() => settle(page)));
}

async function signIn(page, rec, account) {
  await typeInto(page, page.locator('input[name="email"]'), account.email, 40);
  await typeInto(page, page.locator('input[name="password"]'), account.password, 70);
  await click(page, page.getByText("Remember me", { exact: true }));
  await submit(page, rec, page.getByRole("button", { name: /^Sign in/ }), isAt(account.home));
}

/** Opens a portal page the way a person would: sidebar link, else the account menu. */
async function openPortalPage(page, rec, href) {
  if (new URL(page.url()).pathname === href) return;
  const sidebar = page.locator(`aside a[href="${href}"]`).filter({ visible: true }).first();
  if (await sidebar.count()) {
    await click(page, sidebar);
  } else if (href.endsWith("/profile")) {
    await click(page, page.locator('button[aria-label^="Account menu for"]').filter({ visible: true }).first());
    await sleep(700);
    await click(page, page.getByRole("menuitem", { name: /Your profile/ }));
  } else {
    await patiently(rec, page.goto(BASE + href));
  }
  await patiently(rec, page.waitForURL((url) => url.pathname === href, { timeout: 90_000 }).then(() => settle(page)));
}

/* ---------- the run ---------- */

class Run {
  constructor(browser, outDir) {
    this.browser = browser;
    this.outDir = outDir;
    this.clips = [];
    this.failures = [];
    this.count = 0;
  }

  async newPage() {
    const context = await this.browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
      colorScheme: args.dark ? "dark" : "light",
      locale: "en-US",
    });
    await context.addInitScript(CURSOR_SCRIPT);
    return { context, page: await context.newPage() };
  }

  async clip(page, name, film) {
    const file = path.join(this.outDir, `${String(++this.count).padStart(2, "0")}-${name}.mp4`);
    const rec = new Recorder(page);
    await rec.start(file);
    let error = null;
    try {
      await film(rec);
    } catch (err) {
      error = err;
    }
    const result = await rec.stop();
    if (result) this.clips.push(result);
    const length = result ? `${result.seconds.toFixed(1)} s` : "empty";
    console.log(`  ${error ? "✗" : "✓"} ${path.basename(file)} (${length})${error ? ` — ${error.message}` : ""}`);
    if (error) this.failures.push(`${name}: ${error.message}`);
    return !error;
  }

  async publicPages(includeAuthPages) {
    console.log("\nPublic pages");
    const { context, page } = await this.newPage();
    const pages = includeAuthPages ? [...PUBLIC_PAGES, ...AUTH_PAGES] : PUBLIC_PAGES;
    for (const [name, href] of pages) {
      try {
        await page.goto(BASE + href, { waitUntil: "domcontentloaded", timeout: 90_000 });
        await settle(page);
      } catch (err) {
        console.log(`  ✗ ${name} did not open — ${err.message}`);
        this.failures.push(`${name}: ${err.message}`);
        continue;
      }
      await this.clip(page, name, () => filmPage(page));
    }
    await context.close();
  }

  async portal(account) {
    console.log(`\n${account.title}`);
    const { context, page } = await this.newPage();
    try {
      let signedIn;
      if (account.create) {
        await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded" });
        await settle(page);
        const created = await this.clip(page, `${account.key}-sign-up`, (rec) => signUp(page, rec, account));
        if (!created) return;
        signedIn = await this.clip(page, `${account.key}-sign-out-and-sign-in`, async (rec) => {
          await signOut(page, rec);
          await signIn(page, rec, account);
        });
      } else {
        await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
        await settle(page);
        signedIn = await this.clip(page, `${account.key}-sign-in`, (rec) => signIn(page, rec, account));
      }
      if (!signedIn) return;

      for (const [name, href] of account.pages) {
        await this.clip(page, name, async (rec) => {
          await openPortalPage(page, rec, href);
          await filmPage(page);
        });
      }
    } finally {
      await context.close();
    }
  }
}

async function wakeApi() {
  process.stdout.write("\nWaking the CityPulse API (it sleeps when idle)… ");
  const until = Date.now() + 150_000;
  while (Date.now() < until) {
    try {
      const response = await fetch(`${API}/`, { signal: AbortSignal.timeout(75_000) });
      console.log(`ready (HTTP ${response.status}).`);
      return;
    } catch {
      await sleep(3000);
    }
  }
  console.log("no answer yet; recording anyway.");
}

async function joinClips(outDir, clips) {
  if (clips.length === 0) return null;
  const list = path.join(outDir, "clips.txt");
  await writeFile(list, clips.map((c) => `file '${path.basename(c.file)}'`).join("\n") + "\n");
  const full = path.join(outDir, "00-full-walkthrough.mp4");
  const code = await new Promise((resolve) => {
    const ff = spawn(ffmpegPath, ["-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", "clips.txt", "-c", "copy", "-movflags", "+faststart", path.basename(full)], { cwd: outDir, stdio: "inherit" });
    ff.on("close", resolve);
  });
  await rm(list, { force: true });
  return code === 0 ? full : null;
}

async function launch() {
  const channel = String(args.browser ?? "msedge");
  const options = { headless: !args.headed, args: ["--hide-scrollbars", "--disable-features=Translate"] };
  try {
    return await chromium.launch({ ...options, channel });
  } catch (err) {
    if (channel !== "msedge") throw err;
    console.log("Edge did not start; trying Chrome.");
    return chromium.launch({ ...options, channel: "chrome" });
  }
}

async function main() {
  console.log(`CityPulse walkthrough recorder\nSite: ${BASE}`);
  const accounts = [];
  if (!args["public-only"]) {
    console.log("\nAnswer a few questions; nothing you type is saved to disk.");
    console.log("Whatever you type into the sign-up form (name, email, phone) is visible in the video.");
    for (const key of ["owner", "authority", "admin"]) {
      const account = await askAccount(key);
      if (account) accounts.push(account);
    }
  }

  const outDir = path.join(HERE, "videos", stamp());
  await mkdir(outDir, { recursive: true });
  console.log(`\nSaving videos to ${outDir}`);

  const browser = await launch();
  const run = new Run(browser, outDir);
  const started = Date.now();
  try {
    await run.publicPages(accounts.length === 0);
    if (accounts.length) await wakeApi();
    for (const account of accounts) await run.portal(account);
  } finally {
    await browser.close();
  }

  const full = await joinClips(outDir, run.clips);
  const total = run.clips.reduce((sum, c) => sum + c.seconds, 0);
  console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)} s.`);
  console.log(`${run.clips.length} clips, ${Math.floor(total / 60)} min ${Math.round(total % 60)} s of video.`);
  if (full) console.log(`Full video: ${full}`);
  if (run.failures.length) {
    console.log("\nProblems:");
    for (const failure of run.failures) console.log(`  - ${failure}`);
    process.exitCode = 1;
  }
}

export { Run, PORTALS, launch, joinClips };

const runDirectly = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (runDirectly) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
