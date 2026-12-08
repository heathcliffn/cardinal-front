// Cardinal panel. Plain JavaScript, no build step: served by the Rust binary.
// supabase-js 2.120.0 (MIT), vendored in web/vendor so the panel loads no third-party scripts.
const { createClient } = window.supabase;

const app = document.getElementById("app");
const STEP_NAMES = {
  clone: "Clone repo", detect: "Detect stack", build: "Build image", push: "Push image",
  start: "Start container", health: "Health check", live: "Live",
};
let cfg, supabase, session, socket;

// ---- tiny helpers ----------------------------------------------------------
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer); toast.timer = setTimeout(() => (t.hidden = true), 5000);
}
async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.access_token}`, ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
function when(ts) { return ts ? new Date(ts).toLocaleString() : ""; }
function badge(status) { return h("span", { class: `badge ${status}` }, status); }
function bytes(n) { return n >= 1 << 30 ? `${(n / (1 << 30)).toFixed(2)} GB` : `${Math.round(n / (1 << 20))} MB`; }
function guard(fn) {
  return async (e) => {
    const btn = e?.currentTarget; if (btn) btn.disabled = true;
    try { await fn(e); } catch (err) { toast(err.message); } finally { if (btn) btn.disabled = false; }
  };
}

// ---- boot --------------------------------------------------------------------
async function boot() {
  cfg = await (await fetch("/api/config")).json();
  supabase = createClient(cfg.supabase_url, cfg.supabase_anon_key);
  ({ data: { session } } = await supabase.auth.getSession());
  supabase.auth.onAuthStateChange((_e, s) => { session = s; });
  window.addEventListener("hashchange", route);
  route();
}

function header() {
  const who = document.getElementById("who");
  who.replaceChildren();
  if (session) {
    who.append(h("span", { class: "muted" }, session.user.email || ""), " ",
      h("button", { onclick: async () => { await supabase.auth.signOut(); session = null; route(); } }, "Sign out"));
  }
}

function route() {
  if (socket) { socket.close(); socket = null; }
  header();
  if (!session) return signIn();
  const [, kind, id] = location.hash.split("/");
  if (kind === "p" && id) return projectPage(Number(id));
  if (kind === "d" && id) return deploymentPage(Number(id));
  return dashboard();
}

function signIn() {
  const go = (provider) => supabase.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin } });
  app.replaceChildren(h("div", { class: "card signin" },
    h("h1", {}, "Sign in to Cardinal"),
    h("p", { class: "muted" }, "Deploy your GitHub repos in a few clicks."),
    h("button", { class: "primary", onclick: () => go("github") }, "Continue with GitHub"),
    h("button", { onclick: () => go("google") }, "Continue with Google")));
}

// ---- dashboard -----------------------------------------------------------------
async function dashboard() {
  app.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  const [projects, dbs, usage, me] = await Promise.all([api("/api/projects"), api("/api/databases"), api("/api/usage"), api("/api/me")]);

  const list = projects.length
    ? h("div", { class: "grid" }, projects.map((p) => h("a", { href: `#/p/${p.id}`, class: "card", style: "text-decoration:none" },
        h("h2", {}, p.slug), h("div", { class: "muted" }, p.repo, " · ", p.branch), h("div", { class: "muted" }, p.url))))
    : h("p", { class: "muted" }, "No projects yet. Add one below.");

  const f = {};
  const form = h("div", { class: "card" },
    h("h2", {}, "New project"),
    !me.github_login && h("p", { class: "muted" }, "Sign in with GitHub, or link GitHub to your account, to deploy repos."),
    h("p", { class: "muted" }, "First install the ", h("a", { href: cfg.github_install_url, target: "_blank" }, "Cardinal GitHub App"), " on the repo."),
    h("label", {}, "Name (becomes name.", cfg.apps_domain, ")"), f.slug = h("input", { placeholder: "my-shop" }),
    h("label", {}, "Repository"), f.repo = h("input", { placeholder: "owner/repo" }),
    h("div", { class: "row" },
      h("div", { style: "flex:1" }, h("label", {}, "Branch"), f.branch = h("input", { value: "main" })),
      h("div", { style: "flex:1" }, h("label", {}, "Build"), f.pack = h("select", {}, h("option", { value: "nixpacks" }, "Detect automatically"), h("option", { value: "dockerfile" }, "Dockerfile"))),
      h("div", { style: "width:110px" }, h("label", {}, "Port"), f.port = h("input", { value: "3000", type: "number" }))),
    h("p", {}, h("button", { class: "primary", onclick: guard(async () => {
      const p = await api("/api/projects", { method: "POST", body: {
        slug: f.slug.value, repo: f.repo.value, branch: f.branch.value, build_pack: f.pack.value, port: Number(f.port.value) } });
      location.hash = `#/p/${p.id}`;
    }) }, "Create project")));

  const used = (usage.mysql_bytes || 0) + (usage.volume_bytes || 0);
  const storage = h("div", { class: "card" },
    h("h2", {}, "Storage"),
    h("div", { class: "meter" }, h("div", { style: `width:${Math.min(100, (used / usage.limit_bytes) * 100)}%` })),
    h("p", { class: "muted" }, `${bytes(used)} of ${bytes(usage.limit_bytes)} used`));

  app.replaceChildren(h("h1", {}, "Projects"), list, form, databasesCard(dbs), storage);
}

function databasesCard(dbs) {
  const reveal = h("div");
  const show = (r) => reveal.replaceChildren(
    h("p", {}, "Copy this now. The password is not shown again:"), h("div", { class: "secret" }, r.url));
  const has = (k) => dbs.find((d) => d.kind === k);
  const rowFor = (kind, label) => {
    const d = has(kind);
    return h("tr", {}, h("td", {}, label), h("td", { class: "muted" }, d ? `${d.name} @ ${d.host}` : "Not created"),
      h("td", {}, d
        ? h("span", { class: "row" },
            kind === "mysql" && h("button", { onclick: guard(async () => show(await api(`/api/databases/mysql/rotate`, { method: "POST" }))) }, "New password"),
            h("button", { class: "danger", onclick: guard(async () => {
              if (!confirm(`Delete your ${label} database and all its data?`)) return;
              await api(`/api/databases/${kind}`, { method: "DELETE" }); dashboard(); }) }, "Delete"))
        : h("button", { onclick: guard(async () => { show(await api("/api/databases", { method: "POST", body: { kind } })); }) }, "Create")));
  };
  return h("div", { class: "card" }, h("h2", {}, "Databases"),
    h("table", {}, h("tbody", {}, rowFor("mysql", "MySQL"), rowFor("redis", "Redis"))), reveal);
}

// ---- project -------------------------------------------------------------------
async function projectPage(id) {
  app.replaceChildren(h("p", { class: "muted" }, "Loading…"));
  const [p, env, deps] = await Promise.all([api(`/api/projects/${id}`), api(`/api/projects/${id}/env`), api(`/api/projects/${id}/deployments`)]);

  const deployBtn = h("button", { class: "primary", onclick: guard(async () => {
    const r = await api(`/api/projects/${id}/deploy`, { method: "POST" });
    location.hash = `#/d/${r.deployment_id}`;
  }) }, "Deploy now");
  const action = (a, label) => h("button", { onclick: guard(async () => { await api(`/api/projects/${id}/action/${a}`, { method: "POST" }); toast(`${label} requested`); }) }, label);

  const s = {};
  const settings = h("div", { class: "card" }, h("h2", {}, "Settings"),
    h("div", { class: "row" },
      h("div", { style: "flex:1" }, h("label", {}, "Branch"), s.branch = h("input", { value: p.branch })),
      h("div", { style: "flex:1" }, h("label", {}, "Build"), s.pack = h("select", {},
        h("option", { value: "nixpacks", selected: p.build_pack === "nixpacks" }, "Detect automatically"),
        h("option", { value: "dockerfile", selected: p.build_pack === "dockerfile" }, "Dockerfile"))),
      h("div", { style: "width:110px" }, h("label", {}, "Port"), s.port = h("input", { value: p.port, type: "number" }))),
    h("p", {}, h("button", { onclick: guard(async () => {
      await api(`/api/projects/${id}`, { method: "PATCH", body: { branch: s.branch.value, build_pack: s.pack.value, port: Number(s.port.value) } });
      toast("Saved. Deploy to apply.");
    }) }, "Save settings")));

  const ek = h("input", { placeholder: "KEY" }), ev = h("input", { placeholder: "value", type: "password" });
  const envCard = h("div", { class: "card" }, h("h2", {}, "Environment variables"),
    h("table", {}, h("tbody", {}, env.length ? env.map((v) => h("tr", {}, h("td", {}, h("code", {}, v.key)), h("td", { class: "muted" }, "••••••"),
      h("td", {}, h("button", { class: "danger", onclick: guard(async () => { await api(`/api/projects/${id}/env/${v.id}`, { method: "DELETE" }); projectPage(id); }) }, "Remove"))))
      : h("tr", {}, h("td", { class: "muted" }, "None yet.")))),
    h("div", { class: "row", style: "margin-top:10px" }, h("div", { style: "flex:1" }, ek), h("div", { style: "flex:2" }, ev),
      h("button", { onclick: guard(async () => {
        await api(`/api/projects/${id}/env`, { method: "PUT", body: { vars: [{ key: ek.value.trim(), value: ev.value }] } });
        toast("Saved. Deploy to apply."); projectPage(id);
      }) }, "Add")));

  const history = h("div", { class: "card" }, h("h2", {}, "Deployments"),
    deps.length ? h("table", {}, h("tbody", {}, deps.map((d) => h("tr", {},
      h("td", {}, h("a", { href: `#/d/${d.id}` }, `#${d.id}`)), h("td", {}, badge(d.status)),
      h("td", { class: "muted" }, d.trigger_kind, d.commit_sha ? ` · ${d.commit_sha.slice(0, 7)}` : ""),
      h("td", { class: "muted" }, when(d.created_at))))))
    : h("p", { class: "muted" }, "Not deployed yet."));

  const logsBox = h("div", { class: "logs" }, h("span", { class: "muted" }, "Press Load to see your app's output."));
  const runtime = h("div", { class: "card" }, h("div", { class: "row spread" }, h("h2", {}, "App logs"),
    h("button", { onclick: guard(async () => renderLines(logsBox, await api(`/api/projects/${id}/runtime-logs`), true)) }, "Load")), logsBox);

  app.replaceChildren(
    h("div", { class: "row spread" }, h("div", {}, h("h1", {}, p.slug), h("a", { href: p.url, target: "_blank", class: "muted" }, p.url)),
      h("div", { class: "row" }, action("restart", "Restart"), action("stop", "Stop"), deployBtn)),
    h("p", { class: "muted" }, p.repo, " · ", p.branch),
    history, settings, envCard, runtime,
    h("div", { class: "card" }, h("h2", {}, "Danger zone"), h("button", { class: "danger", onclick: guard(async () => {
      if (prompt(`Type ${p.slug} to delete this project and its data`) !== p.slug) return;
      await api(`/api/projects/${id}`, { method: "DELETE" }); location.hash = "#/";
    }) }, "Delete project")));
}

// ---- live deployment ---------------------------------------------------------------
function renderSteps(box, steps) {
  box.replaceChildren(...steps.flatMap((s, i) => [
    i ? h("span", { class: "arrow" }, "→") : null,
    h("div", { class: `step ${s.status}` }, h("span", { class: "n" }, STEP_NAMES[s.name] || s.name), h("span", { class: "s" }, s.status)),
  ]).filter(Boolean));
}

function renderLines(box, lines, replace) {
  if (replace) box.replaceChildren();
  const stick = box.scrollTop + box.clientHeight >= box.scrollHeight - 30;
  for (const l of lines) {
    box.append(h("div", { class: l.stream === "stderr" ? "err" : "" },
      l.ts ? h("span", { class: "ts" }, new Date(l.ts).toLocaleTimeString()) : null, l.text));
  }
  if (stick || replace) box.scrollTop = box.scrollHeight;
}

function deploymentPage(id) {
  const status = h("span", {}, badge("connecting"));
  const flow = h("div", { class: "flow" });
  const box = h("div", { class: "logs" });
  app.replaceChildren(
    h("div", { class: "row spread" }, h("h1", {}, `Deployment #${id}`), status),
    h("div", { class: "card" }, h("h2", {}, "Steps"), flow),
    h("div", { class: "card" }, h("h2", {}, "Build log"), box),
    h("p", {}, h("a", { href: "javascript:history.back()" }, "← Back")));

  const proto = location.protocol === "https:" ? "wss" : "ws";
  socket = new WebSocket(`${proto}://${location.host}/api/deployments/${id}/stream`);
  socket.onopen = () => socket.send(JSON.stringify({ token: session.access_token }));
  socket.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    if (ev.type === "snapshot") { status.replaceChildren(badge(ev.status)); renderSteps(flow, ev.steps); renderLines(box, ev.lines, true); }
    if (ev.type === "lines") renderLines(box, ev.lines, false);
    if (ev.type === "steps") renderSteps(flow, ev.steps);
    if (ev.type === "status") status.replaceChildren(badge(ev.status));
    if (ev.type === "error") toast(ev.error);
  };
}

boot().catch((e) => { app.replaceChildren(h("p", {}, "Cardinal could not start: ", e.message)); });
