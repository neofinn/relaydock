/* The app's own start screens: Sign in to a server, or Sign up = set one up on your VPS over SSH from the phone. */
(() => {
  "use strict";
  const CONFIG = Object.assign({ serverUrl: "", appName: "RelayDock" }, window.RD_CONFIG || {});
  const KEY_SERVER = "rd.server";
  const KEY_HOSTKEYS = "rd.hostkeys";
  const DONE = /__RD_DONE__(\d+)/;

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const cap = window.Capacitor;
  const Ssh = cap && cap.isPluginAvailable && cap.isPluginAvailable("Ssh") ? cap.Plugins.Ssh : window.RD_TEST_SSH || null;
  const Http = cap && cap.isPluginAvailable && cap.isPluginAvailable("CapacitorHttp") ? cap.Plugins.CapacitorHttp : null;

  document.title = CONFIG.appName;
  $$("[data-app-name]").forEach((el) => (el.textContent = CONFIG.appName));

  // ---------- helpers ----------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const isIPv4 = (s) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(s) && s.split(".").every((n) => +n <= 255);
  const validDomain = (s) => /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(s);

  function normalizeServer(input) {
    let s = String(input || "").trim();
    if (!s) return null;
    if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
    try {
      const u = new URL(s);
      if (u.protocol !== "https:" && !(u.protocol === "http:" && /^(localhost|127\.0\.0\.1|10\.0\.2\.2)$/.test(u.hostname))) return null;
      return u.origin;
    } catch {
      return null;
    }
  }

  function hostKeys() {
    try {
      return JSON.parse(localStorage.getItem(KEY_HOSTKEYS) || "{}");
    } catch {
      return {};
    }
  }

  /** Opens the server's sign-in page, which finishes signing in (or creates the owner account) by itself. */
  function openServer(server, auth, invite) {
    localStorage.setItem(KEY_SERVER, server);
    // The details go in the #fragment: it never leaves the phone except in the sign-in request itself.
    const frag = auth ? `#rd=${encodeURIComponent(JSON.stringify(auth))}` : "";
    const query = invite ? `?invite=${encodeURIComponent(invite)}` : "";
    location.replace(`${server}/${auth ? "login" : ""}${query}${frag}`);
  }

  async function serverState(server) {
    if (!Http) return null;
    const res = await Http.request({ url: `${server}/api/auth/state`, method: "GET", headers: { accept: "application/json" }, connectTimeout: 10000, readTimeout: 10000 });
    if (res.status !== 200) throw new Error(`The server answered ${res.status}`);
    const data = typeof res.data === "string" ? JSON.parse(res.data) : res.data;
    if (!data || typeof data.needsSetup !== "boolean") throw new Error("That address isn't a RelayDock server");
    return data;
  }

  // ---------- navigation ----------
  function show(id) {
    $$(".screen").forEach((s) => s.classList.toggle("hidden", s.id !== id));
    window.scrollTo(0, 0);
  }
  $$("[data-go]").forEach((b) => b.addEventListener("click", () => show(b.dataset.go)));

  const saved = localStorage.getItem(KEY_SERVER);
  const switching = new URLSearchParams(location.search).has("switch");
  if (saved && !switching) {
    location.replace(`${saved}/`);
    return;
  }
  if (saved) {
    $("#resume").classList.remove("hidden");
    $("#resume-url").textContent = saved.replace(/^https:\/\//, "");
    $("#resume-go").addEventListener("click", () => openServer(saved));
  }
  // Only this phone's own last server: never a built-in one, so nobody lands on someone else's server by default.
  $("#signin-form").server.value = saved || "";
  show("welcome");

  // ---------- Sign in ----------
  $("#signin-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = e.currentTarget;
    const err = $("#signin-error");
    const btn = $("button[type=submit]", f);
    err.textContent = "";
    const server = normalizeServer(f.server.value);
    if (!server) {
      err.textContent = "Enter your server's address, like relay.example.com. It's the address you set up with Sign up, or the one in your invite link.";
      return;
    }
    // An invite link (…/login?invite=…) creates the account on that server.
    let invite = null;
    try {
      invite = new URL(/^https?:\/\//i.test(f.server.value.trim()) ? f.server.value.trim() : `https://${f.server.value.trim()}`).searchParams.get("invite");
    } catch {}
    btn.disabled = true;
    try {
      let state = null;
      try {
        state = await serverState(server);
      } catch (x) {
        err.textContent = `Couldn't reach ${server}: ${x.message || x}`;
        return;
      }
      openServer(
        server,
        { m: (state && state.needsSetup) || invite ? "setup" : "login", e: f.email.value.trim(), p: f.password.value },
        invite,
      );
    } finally {
      btn.disabled = false;
    }
  });

  // ---------- Sign up ----------
  const form = $("#signup-form");
  if (!Ssh) {
    form.classList.add("hidden");
    $("#no-ssh").classList.remove("hidden");
    $("#no-ssh-cmd").textContent = `curl -fsSL ${CONFIG.serverUrl || "https://your.server"}/install.sh | bash -s -- your.domain.com`;
  }
  $$("input[name=auth]", form).forEach((r) =>
    r.addEventListener("change", () => $$("[data-auth]", form).forEach((el) => el.classList.toggle("hidden", el.dataset.auth !== form.auth.value))),
  );
  form.host.addEventListener("input", () => {
    const h = form.host.value.trim();
    $("#domain-hint").textContent = isIPv4(h)
      ? `Leave empty to use ${h.replace(/\./g, "-")}.sslip.io (free, works right away). For your own domain, point its A record at ${h} first.`
      : "Leave empty to get a free address for your IP. For your own domain, point its A record at the IP first.";
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const err = $("#signup-error");
    err.textContent = "";
    const host = form.host.value.trim().replace(/^ssh:\/\//, "");
    const port = parseInt(form.port.value, 10);
    let domain = form.domain.value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (!domain) {
      if (isIPv4(host)) domain = `${host.replace(/\./g, "-")}.sslip.io`;
      else if (validDomain(host)) domain = host.toLowerCase();
    }
    const problems = [];
    if (!host) problems.push("Enter your VPS's IP address.");
    if (!(port > 0 && port < 65536)) problems.push("The SSH port must be a number like 22.");
    if (!validDomain(domain)) problems.push("Enter a domain like relay.example.com, or leave it empty.");
    if (form.password.value.length < 10) problems.push("Your account password needs at least 10 characters.");
    if (form.auth.value === "password" && !form.sshPassword.value) problems.push("Enter the VPS password.");
    if (form.auth.value === "key" && !/BEGIN [A-Z ]*PRIVATE KEY/.test(form.privateKey.value)) problems.push("Paste the whole private key, with its BEGIN and END lines.");
    if (problems.length) {
      err.textContent = problems.join("\n");
      return;
    }
    setup.start({
      host,
      port,
      username: form.username.value.trim() || "root",
      password: form.auth.value === "password" ? form.sshPassword.value : undefined,
      privateKey: form.auth.value === "key" ? form.privateKey.value : undefined,
      passphrase: form.auth.value === "key" ? form.passphrase.value || undefined : undefined,
      domain,
      email: form.email.value.trim(),
      accountPassword: form.password.value,
    });
  });

  // ---------- Setup: terminal + installer ----------
  const setup = (() => {
    let term = null;
    let fit = null;
    let sessionId = null;
    let channelId = null;
    let job = null;
    let watch = null; // resolves the wait for the installer's end marker
    let tail = "";
    const decoder = new TextDecoder();
    const listeners = [];

    function ensureTerm() {
      if (term) return;
      term = new window.Terminal({
        fontSize: 12,
        fontFamily: 'ui-monospace, "SF Mono", Menlo, "Roboto Mono", monospace',
        theme: { background: "#000000" },
        convertEol: false,
        scrollback: 5000,
        cursorBlink: true,
      });
      fit = new window.FitAddon.FitAddon();
      term.loadAddon(fit);
      term.open($("#term"));
      term.onData((d) => channelId && Ssh.write({ channelId, data: d }).catch(() => {}));
      const refit = () => {
        try {
          fit.fit();
          if (channelId) Ssh.resize({ channelId, cols: term.cols, rows: term.rows });
        } catch {}
      };
      window.addEventListener("resize", refit);
      new ResizeObserver(refit).observe($(".term-wrap"));
      setTimeout(refit, 50);
    }

    async function listen() {
      if (listeners.length) return;
      listeners.push(
        await Ssh.addListener("data", (ev) => {
          if (ev.channelId !== channelId) return;
          const bytes = Uint8Array.from(atob(ev.data), (c) => c.charCodeAt(0));
          term.write(bytes);
          tail = (tail + decoder.decode(bytes, { stream: true })).slice(-400);
          const m = tail.match(DONE);
          if (m && watch) {
            const w = watch;
            watch = null;
            w(parseInt(m[1], 10));
          }
        }),
      );
      listeners.push(
        await Ssh.addListener("closed", (ev) => {
          if (ev.channelId !== channelId) return;
          channelId = null;
          term.write("\r\n\x1b[33m[connection closed]\x1b[0m\r\n");
          if (watch) {
            const w = watch;
            watch = null;
            w(-1);
          }
        }),
      );
    }

    function step(name, state) {
      const li = $(`#steps [data-step="${name}"]`);
      if (li) li.className = state || "";
    }
    function status(text, isError) {
      const el = $("#setup-status");
      el.textContent = text || "";
      el.classList.toggle("error", !!isError);
    }
    const exec = (command, opts = {}) => Ssh.exec({ sessionId, command, timeoutMs: 60000, ...opts });

    async function disconnect() {
      if (sessionId) await Ssh.close({ sessionId }).catch(() => {});
      sessionId = null;
      channelId = null;
    }

    async function run(job) {
      const { host, port, username, domain } = job;
      $("#setup-retry").classList.add("hidden");
      $$("#steps li").forEach((li) => (li.className = ""));
      status("");

      // 1. Connect (the server's identity is remembered, and a change is refused).
      step("connect", "active");
      status(`Connecting to ${username}@${host}…`);
      const known = hostKeys();
      const keyId = `${host}:${port}`;
      let conn;
      try {
        conn = await Ssh.connect({
          host,
          port,
          username,
          password: job.password,
          privateKey: job.privateKey,
          passphrase: job.passphrase,
          expectedFingerprint: known[keyId],
        });
      } catch (x) {
        step("connect", "failed");
        if (x && x.code === "HOST_KEY_CHANGED") {
          status(
            "This server's identity changed since the last time. If you reinstalled the VPS that's expected: tap Try again to trust the new one. If you didn't, stop here.",
            true,
          );
          job.trustNewKey = true;
          delete known[keyId];
          localStorage.setItem(KEY_HOSTKEYS, JSON.stringify(known));
        } else status((x && x.message) || "Couldn't connect", true);
        return false;
      }
      sessionId = conn.sessionId;
      known[keyId] = conn.fingerprint;
      localStorage.setItem(KEY_HOSTKEYS, JSON.stringify(known));
      term.write(`\x1b[90mConnected. Server key ${conn.keyType} ${conn.fingerprint}\x1b[0m\r\n`);

      const who = await exec("id -u; . /etc/os-release 2>/dev/null; echo \"$ID $VERSION_ID\"; free -m | awk '/^Mem:/{print $2}'; echo \"$HOME\"");
      const [uid, os, memMb, home] = who.stdout.trim().split("\n");
      // Absolute paths: under sudo, ~ would mean root's home.
      const SCRIPT = sq(`${(home || "/tmp").trim()}/relaydock-install.sh`);
      const LOG = sq(`${(home || "/tmp").trim()}/relaydock-install.log`);
      const root = uid.trim() === "0";
      if (!/^ubuntu|^debian/.test(os || "")) term.write(`\x1b[33mThis looks like ${os || "an unknown system"}; the installer is made for Ubuntu 22.04/24.04.\x1b[0m\r\n`);
      if (+memMb && +memMb < 1800) term.write(`\x1b[33mOnly ${memMb} MB of memory: 4 GB or more is recommended.\x1b[0m\r\n`);
      step("connect", "done");

      // A domain of your own must point at this VPS before certificates can work.
      if (!/\.sslip\.io$/.test(domain)) {
        const dns = await exec(
          `getent ahostsv4 ${sq(domain)} | awk 'NR==1{print $1}'; echo; (curl -fsS --max-time 6 https://api.ipify.org || hostname -I) 2>/dev/null`,
        );
        const [resolved, , ...mine] = dns.stdout.split("\n");
        const ips = mine.join(" ");
        if (!resolved.trim()) {
          step("install", "failed");
          status(`${domain} doesn't point anywhere yet. Add an A record for it with the VPS's IP (${isIPv4(host) ? host : ips.trim()}), wait a few minutes, then Try again. Or go back and leave the domain empty.`, true);
          return false;
        }
        if (!ips.includes(resolved.trim()) && resolved.trim() !== host) {
          step("install", "failed");
          status(`${domain} points at ${resolved.trim()}, not at this VPS (${ips.trim() || host}). Fix its A record, then Try again.`, true);
          return false;
        }
      }

      // 2. Upload the installer this app carries, and run it (in the background on the VPS, so a dropped
      //    connection doesn't stop it; the terminal follows its log).
      step("install", "active");
      status("Installing. This downloads Docker and the engine, then starts it.");
      const running = await exec(`pgrep -f '[r]elaydock-install.sh' >/dev/null && echo running || true`);
      if (!root && !running.stdout.includes("running")) term.write("\x1b[33mType your VPS password in the terminal if it asks for it (sudo).\x1b[0m\r\n");
      const shell = await Ssh.shell({ sessionId, cols: term.cols, rows: term.rows });
      channelId = shell.channelId;
      tail = "";
      const ended = new Promise((r) => (watch = r));
      if (running.stdout.includes("running")) {
        term.write("\x1b[90mThe installer is already running: following it.\x1b[0m\r\n");
        await Ssh.write({ channelId, data: `tail -n +1 -f ${LOG}\n` });
      } else {
        const script = await (await fetch("vendor/install.sh")).text();
        const up = await exec(`cat > ${SCRIPT} && chmod 700 ${SCRIPT}`, { stdin: script });
        if (up.exitStatus !== 0) {
          step("install", "failed");
          status(`Couldn't copy the installer: ${up.stderr || up.stdout}`, true);
          return false;
        }
        const inner = `bash ${SCRIPT} ${sq(domain)}; echo "__RD_DONE__$?"`;
        const launch = root
          ? `(setsid bash -c ${sq(inner)} > ${LOG} 2>&1 < /dev/null &); sleep 1; tail -n +1 -f ${LOG}`
          : `sudo -v && (sudo setsid bash -c ${sq(inner)} > ${LOG} 2>&1 < /dev/null &); sleep 1; tail -n +1 -f ${LOG}`;
        await Ssh.write({ channelId, data: `${launch}\n` });
      }
      const code = await ended;
      if (channelId) await Ssh.write({ channelId, data: "\x03" }).catch(() => {});
      if (code !== 0) {
        step("install", "failed");
        status(
          code < 0
            ? "The connection dropped. The installer keeps running on the VPS: tap Try again to follow it."
            : "The installer stopped with an error (see the terminal). You can type commands below to look into it, then Try again.",
          true,
        );
        return false;
      }
      step("install", "done");

      // 3. The site answers over HTTPS with a real certificate (checked from the phone when possible).
      step("https", "active");
      const server = `https://${domain}`;
      let state = null;
      for (let i = 0; i < 60 && !state; i++) {
        status(i ? `Waiting for ${domain} and its certificate… (${i * 5}s)` : `Checking ${server}…`);
        try {
          if (Http) state = await serverState(server);
          else {
            const r = await exec(`curl -fsS --max-time 8 ${sq(`${server}/api/auth/state`)}`);
            if (r.exitStatus === 0) state = JSON.parse(r.stdout);
          }
        } catch {}
        if (!state) await sleep(5000);
      }
      if (!state) {
        step("https", "failed");
        status(`${server} isn't answering yet. Check that ports 80 and 443 are open in your VPS provider's firewall, then Try again.`, true);
        return false;
      }
      step("https", "done");

      // 4. The server's own sign-in page creates the owner account (or signs in, if it already has one).
      step("account", "active");
      status("Creating your account…");
      await exec(`rm -f ${SCRIPT}`).catch(() => {});
      await disconnect();
      await sleep(400);
      openServer(server, { m: state.needsSetup ? "setup" : "login", e: job.email, p: job.accountPassword });
      return true;
    }

    async function start(j) {
      job = j;
      show("setup");
      $("#setup-target").textContent = `${j.username}@${j.host} → https://${j.domain}`;
      ensureTerm();
      await listen();
      await go();
    }

    async function go() {
      try {
        const ok = await run(job);
        if (!ok) $("#setup-retry").classList.remove("hidden");
      } catch (x) {
        status((x && x.message) || String(x), true);
        $("#setup-retry").classList.remove("hidden");
      }
    }

    $("#setup-retry").addEventListener("click", async () => {
      await disconnect();
      term.write("\r\n");
      go();
    });
    $("#setup-back").addEventListener("click", async () => {
      await disconnect();
      show("signup");
    });
    const KEYS = { "ctrl-c": "\x03", tab: "\t", up: "\x1b[A", down: "\x1b[B", esc: "\x1b" };
    $$("#keys [data-key]").forEach((b) =>
      b.addEventListener("click", () => {
        if (channelId) Ssh.write({ channelId, data: KEYS[b.dataset.key] }).catch(() => {});
        term && term.focus();
      }),
    );
    return { start };
  })();
})();
