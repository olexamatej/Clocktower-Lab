const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
let config,
  configId = null,
  catalog = [],
  roles = [],
  scripts = [],
  sections = [],
  selectedRun = null,
  runData = null,
  cursor = 0,
  follow = true,
  playback = null,
  poll = null;
let editingRef = null,
  editingPlayer = null,
  editorMode = "guided";

async function api(path, body) {
  const response = await fetch(
    "/api/" + path,
    body === undefined
      ? {}
      : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
  );
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || data.detail || `Request failed (${response.status})`);
  return data;
}
let noticeTimer;
function notice(message, error = false) {
  const host = document.querySelector("dialog[open]") || document.body;
  host.append($("notice"));
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $("notice").hidden = true, error ? 9000 : 3000);
  $("notice").hidden = false;
  $("notice").textContent = message;
  $("notice").className = error ? "error" : "";
}
function task(fn) {
  return async (event) => {
    try {
      await fn(event);
    } catch (error) {
      notice(error.message, true);
    }
  };
}
function tab(name) {
  if (name !== "viewer") stopPlayback();
  if (selectedRun) document.querySelector('[data-tab="viewer"]').hidden = false;
  $("notice").hidden = true;
  window.scrollTo(0, 0);
  document.querySelectorAll(".page").forEach((n) => (n.hidden = n.id !== name));
  document
    .querySelectorAll("[data-tab]")
    .forEach((n) => n.classList.toggle("active", n.dataset.tab === name));
}
function option(value, text) {
  const n = el("option", text);
  n.value = value;
  return n;
}
function field(parent, title, value, onChange, type = "text") {
  const label = el("label", title),
    input = el("input");
  input.type = type;
  input.value = value ?? "";
  input.addEventListener("change", () =>
    onChange(type === "number" ? (input.value === "" ? null : Number(input.value)) : input.value),
  );
  label.append(input);
  parent.append(label);
  return input;
}
function choice(parent, title, value, items, onChange) {
  const label = el("label", title),
    select = el("select");
  for (const [v, t] of items) select.append(option(v, t));
  select.value = value;
  select.addEventListener(
    "change",
    task(() => onChange(select.value)),
  );
  label.append(select);
  parent.append(label);
  return select;
}
function btn(text, action, cls) {
  const n = el("button", text, cls);
  n.type = "button";
  n.addEventListener("click", task(action));
  return n;
}
function download(filename, value, type = "application/json") {
  const blob = new Blob([typeof value === "string" ? value : JSON.stringify(value, null, 2)], { type });
  const url = URL.createObjectURL(blob),
    a = el("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const providerOptions = [
  ["mock", "Demo / offline"],
  ["codex", "Codex CLI / ChatGPT login"],
  ["openai", "OpenAI"],
  ["anthropic", "Anthropic"],
  ["einfra", "e-INFRA"],
  ["compatible", "OpenAI-compatible"],
];
const modelPlaceholders = {
  mock: "demo",
  codex: "gpt-6-astra",
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-5",
  einfra: "kimi-k3",
  compatible: "your-model",
};
const piModels = ["kimi-k3", "glm-5.3", "deepseek-v4.1-flash", "qwen3.8-27b", "qwen3.8-flash-next"];
const icons = [..."🦊🐳🦉🐙🦁🐸🐝🐼🦋🐬🐢🦄🐯🐧🐲"];
function slider(parent, title, value, min, max, change) {
  const label = el("label", title + " "), out = el("output", value);
  const input = el("input");
  input.type = "range";
  input.min = min;
  input.max = max;
  input.value = value;
  input.oninput = () => {
    out.value = input.value;
    change(Number(input.value));
  };
  label.append(out, input);
  parent.append(label);
  return input;
}
function modelEditor(parent, model, inherited = {}) {
  const effective = () => ({
    ...inherited,
    ...model,
    generation: Object.fromEntries(
      Object.entries({ ...inherited.generation, ...model.generation }).filter(([, v]) => v !== null),
    ),
  });
  choice(parent, "Provider", effective().provider, providerOptions, (value) => {
    model.provider = value;
    model.model = modelPlaceholders[value];
    model.generation = Object.fromEntries(Object.keys(inherited.generation || {}).map((k) => [k, null]));
    model.service_tier = "default";
    model.base_url = null;
    model.credential_env = null;
    if (value === "einfra") {
      model.context_tokens = 64000;
      model.max_output_tokens = 1024;
      model.retries = 0;
      model.timeout_seconds = 45;
    }
    if (value === "codex") {
      model.service_tier = "ultrafast";
      model.timeout_seconds = 180;
      model.context_tokens = 64000;
      model.max_output_tokens = 4096;
      model.retries = 0;
    }
    parent.replaceChildren();
    modelEditor(parent, model, inherited);
  });
  const modelInput = field(parent, "Model", effective().model, (v) => (model.model = v));
  modelInput.required = true;
  if (effective().provider === "einfra") {
    const list = el("datalist");
    list.id = "pi-" + crypto.randomUUID();
    piModels.forEach((name) => list.append(option(name, name)));
    parent.append(list);
    modelInput.setAttribute("list", list.id);
  }
  if (effective().provider === "codex") choice(parent, "Service tier", effective().service_tier || "default", [["default", "Provider default"], ["fast", "Fast"], ["ultrafast", "Ultrafast · Astra"]], (v) => model.service_tier = v);
  const advanced = el("details"),
    summary = el("summary", "Endpoint, generation & memory");
  advanced.append(summary);
  parent.append(advanced);
  const isCodex = effective().provider === "codex";
  if (isCodex) {
    advanced.append(el("p", "Uses your local Codex login. Output tokens are a budget reservation, not a hard generation limit. Codex manages connection retries."));
  } else {
    field(advanced, "Endpoint base URL (optional)", effective().base_url, (v) => (model.base_url = v || null));
    field(
      advanced,
      "Credential environment variable",
      effective().credential_env,
      (v) => (model.credential_env = v || null),
    );
  }
  const budget = el("details");
  budget.open = model === config.defaults;
  budget.append(el("summary", "Response limits"));
  parent.insertBefore(budget, advanced);
  const limit = effective().max_output_tokens ?? 512;
  const tokens = slider(budget, isCodex ? "Reserved tokens" : "Total output tokens", limit, 64, Math.max(4096, limit), v => model.max_output_tokens = v);
  const exact = field(advanced, "Exact token limit", limit, v => {
    if (!Number.isInteger(v) || v < 64 || v > 65536) { exact.value = tokens.value; return; }
    tokens.max = Math.max(4096, v);
    tokens.value = v;
    tokens.dispatchEvent(new Event("input"));
  }, "number");
  tokens.addEventListener("input", () => exact.value = tokens.value);
  slider(budget, "Decision timeout (s)", effective().timeout_seconds ?? 60, 1, 300, v => model.timeout_seconds = v);
  const two = el("div", undefined, "two");
  advanced.append(two);
  for (const [key, label, fallback] of [
    ["context_tokens", "Context token limit", 16000],
    ...(!isCodex ? [["retries", "Network retries", 2]] : []),
  ])
    field(two, label, effective()[key] ?? fallback, (v) => (model[key] = v), "number");
  choice(
    advanced,
    "Memory policy",
    effective().memory || "recent",
    [
      ["recent", "Recent conversation + private information"],
      ["full", "Full history (stop at context limit)"],
      ["notes", "Private notes + recent conversation"],
    ],
    (v) => (model.memory = v),
  );
  const gen = el("details");
  gen.append(el("summary", "Generation parameters"));
  advanced.append(gen);
  const generation = () => model.generation || (model.generation = {});
  const unset = (k) => {
    if (Object.hasOwn(inherited.generation || {}, k)) generation()[k] = null;
    else delete generation()[k];
  };
  if (["einfra", "compatible"].includes(effective().provider)) {
    const key = "thinking_token_budget";
    const toggle = el("input");
    toggle.type = "checkbox";
    toggle.checked = effective().generation[key] != null;
    const label = el("label", " Separate thinking cap", "check");
    label.prepend(toggle);
    budget.append(label);
    const thinking = slider(budget, "Thinking tokens", effective().generation[key] ?? Math.floor(limit / 2), 0, limit - 1, v => generation()[key] = v);
    thinking.disabled = !toggle.checked;
    toggle.onchange = () => {
      thinking.disabled = !toggle.checked;
      if (toggle.checked) generation()[key] = Number(thinking.value);
      else unset(key);
    };
    tokens.addEventListener("input", () => {
      thinking.max = Number(tokens.value) - 1;
      thinking.parentElement.querySelector("output").value = thinking.value;
      if (toggle.checked) generation()[key] = Number(thinking.value);
    });
    budget.append(el("p", "Total includes reasoning. Enable the separate cap only on endpoints supporting thinking_token_budget. Other servers may ignore or reject it.", "help"));
  }
  for (const [key, label] of [
    ["temperature", "Temperature"],
    ["top_p", "Top P"],
    ["top_k", "Top K (Anthropic)"],
    ["seed", "Generation seed"],
    ["frequency_penalty", "Frequency penalty"],
    ["presence_penalty", "Presence penalty"],
  ])
    field(
      gen,
      label,
      effective().generation[key],
      (v) => {
        if (v === null) unset(key);
        else generation()[key] = v;
      },
      "number",
    );
  field(gen, "Stop sequences (separate with |)", effective().generation.stop?.join("|") || "", (v) => {
    if (v) generation().stop = v.split("|");
    else unset("stop");
  });
  choice(
    gen,
    "Reasoning effort (supported OpenAI models)",
    effective().generation.reasoning_effort || "",
    [
      ["", "Provider default"],
      ["low", "Low"],
      ["medium", "Medium"],
      ["high", "High"],
    ],
    (v) => {
      if (v) generation().reasoning_effort = v;
      else unset("reasoning_effort");
    },
  );
  field(
    advanced,
    "Input price / million tokens (optional)",
    effective().input_cost_per_million,
    (v) => (model.input_cost_per_million = v),
    "number",
  );
  field(
    advanced,
    "Output price / million tokens (optional)",
    effective().output_cost_per_million,
    (v) => (model.output_cost_per_million = v),
    "number",
  );
  advanced.append(
    btn("List endpoint models", async () => {
      const names = await api("models", effective());
      const list = el("datalist");
      list.id = "models-" + crypto.randomUUID();
      names.forEach((n) => list.append(option(n, n)));
      parent.append(list);
      modelInput.setAttribute("list", list.id);
      notice(`${names.length} models loaded. Choose in the Model field.`);
    }),
  );
}
const piDefaults = {
  provider: "einfra", model: piModels[0], generation: {}, base_url: null, credential_env: null,
  service_tier: "default", max_output_tokens: 1024, timeout_seconds: 45, context_tokens: 64000, retries: 0,
};
let einfraAvailable = false;
function currentPreset() {
  const shared = config.defaults;
  const individual = config.players.some(p => Object.keys(p.model).length);
  if (!individual && shared.provider === "mock") return "demo";
  if (shared.provider === "einfra" && !shared.base_url && !shared.credential_env) {
    if (!individual && shared.model === piModels[0]) return "pi";
    if (config.players.every((p, i) => Object.keys(p.model).length === 1 && p.model.model === piModels[i % piModels.length]))
      return "mix";
  }
  return "custom";
}
function syncPreset() {
  const preset = currentPreset();
  $("preset").value = preset;
  $("players").classList.toggle("shared", !config.roles && ["pi", "demo"].includes(preset));
  $("model-hint").hidden = einfraAvailable || !["pi", "mix"].includes(preset);
  $("model-hint").textContent = "No e-INFRA token. Start with --pi-einfra web.";
}
function renderPlayers() {
  syncPreset();
  const fixed = config.script === "sects_and_violets";
  $("player-count").disabled = fixed;
  $("fewer").disabled = fixed || config.players.length <= 5;
  $("more").disabled = fixed || config.players.length >= 15;
  const expanded = $("players").querySelector("details[open]")?.dataset.player;
  $("players").replaceChildren();
  $("player-total").textContent = `(${config.players.length})`;
  config.players.forEach((p, index) => {
    const card = el("details", undefined, "player"),
      top = el("div", undefined, "player-top");
    card.name = "seats";
    card.dataset.player = p.id;
    card.open = p.id === expanded;
    const summary = el("summary");
    const avatar = el("span", "", "avatar");
    avatar.style.setProperty("--speaker-color", playerColors[index]);
    const identity = el("strong"), persona = el("span", "", "persona-name"), model = el("span", "", "model-name");
    function describe() {
      avatar.textContent = p.icon || icons[index];
      identity.textContent = p.name;
      persona.textContent = catalog.find(item => item.ref === p.persona)?.name || "Custom";
      const provider = p.model.provider ?? config.defaults.provider;
      const modelName = p.model.model ?? config.defaults.model;
      model.textContent = provider === "mock" ? "Offline" : modelName;
      model.title = provider + " · " + modelName;
      if (config.roles) model.textContent = config.roles[index] ? roleName(config.roles[index]) : "Choose role";
      summary.title = [p.name, persona.textContent, model.title].join(" · ");
    }
    describe();
    summary.append(avatar, identity, persona, model);
    card.append(summary);
    card.addEventListener("change", () => { describe(); syncPreset(); });
    const icon = el("input");
    icon.className = "icon-input";
    icon.setAttribute("aria-label", "Seat " + (index + 1) + " icon");
    icon.title = "Paste an emoji or type initials";
    icon.maxLength = 12;
    icon.placeholder = icons[index];
    icon.value = p.icon || "";
    icon.onchange = () => p.icon = icon.value.trim() || null;
    top.append(icon);
    const name = el("input");
    name.value = p.name;
    name.setAttribute("aria-label", `Seat ${index + 1} name`);
    name.onchange = () => (p.name = name.value);
    top.append(name);
    for (const [label, delta] of [
      ["↑", -1],
      ["↓", 1],
    ]) {
      const b = btn(
        label,
        () => {
          const other = index + delta;
          if (other >= 0 && other < config.players.length) {
            [config.players[index], config.players[other]] = [config.players[other], config.players[index]];
            if (config.roles)
              [config.roles[index], config.roles[other]] = [config.roles[other], config.roles[index]];
            renderPlayers();
          }
        },
        "move",
      );
      b.setAttribute("aria-label", `Move seat ${index + 1} ${delta < 0 ? "up" : "down"}`);
      b.disabled = !config.players[index + delta];
      top.append(b);
    }
    card.append(top);
    const body = el("div", undefined, "player-body");
    const editor = el("div");
    body.append(editor);
    modelEditor(editor, p.model, config.defaults);
    const row = el("div", undefined, "persona-row");
    choice(
      row,
      "Persona",
      p.persona,
      catalog.map((item) => [item.ref, item.name + (item.builtin ? " · template" : "")]),
      async (v) => {
        const source = await api("persona?ref=" + encodeURIComponent(v));
        const copied = await api("personas", {
          text: source.text,
          ref: "players/" + crypto.randomUUID() + ".md",
        });
        p.persona = copied.ref;
        await refreshCatalog();
        renderPlayers();
      },
    );
    row.append(btn("Edit", () => openPersona(p.persona, p.id)));
    body.append(row);
    if (config.roles)
      choice(
        body,
        "Character",
        config.roles[index] || "",
        [["", "Choose character"], ...roles.filter((r) => scripts.find((s) => s.id === config.script)?.roles.includes(r.id)).map((r) => [r.id, r.name + " · " + r.team])],
        (v) => (config.roles[index] = v),
      );
    card.append(body);
    $("players").append(card);
  });
}
const bindings = {
  script: ["script"],
  "godfather-outsiders": ["policy", "godfather_outsiders"],
  "pacifist-save": ["policy", "pacifist_save"],
  regurgitate: ["policy", "shabaloth_regurgitate"],
  "tinker-death": ["policy", "tinker_death"],
  "config-name": ["name"],
  seed: ["seed"],
  rounds: ["conversations", "rounds"],
  "max-days": ["limits", "max_days"],
  "max-turns": ["limits", "max_turns"],
  "max-tokens": ["limits", "max_tokens"],
  runtime: ["limits", "runtime_seconds"],
  "action-retries": ["limits", "action_retries"],
  "max-message": ["conversations", "max_message_chars"],
  whispers: ["conversations", "whispers"],
  misinformation: ["policy", "misinformation"],
  registration: ["policy", "registration"],
  "mayor-bounce": ["policy", "mayor_bounce"],
  "imp-successor": ["policy", "imp_successor"],
  "shuffle-roles": ["shuffle_roles"],
};
function renderConfig() {
  const palermo = config.script === "mestecko_palermo";
  $("palermo-help").hidden = !palermo;
  $("distribution").hidden = palermo;
  $("policy-label").parentElement.hidden = palermo;
  $("sv-setup-help").hidden = config.script !== "sects_and_violets";
  for (const [id, path] of Object.entries(bindings)) {
    const n = $(id),
      value = path.reduce((o, k) => o[k], config);
    if (n.type === "checkbox") n.checked = value;
    else n.value = value;
  }
  $("player-count").value = config.players.length;
  $("manual-roles").checked = !!config.roles;
  $("defaults-editor").replaceChildren();
  modelEditor($("defaults-editor"), config.defaults);
  renderPlayers();
}
async function refreshConfigs() {
  const selected = $("saved-config").value;
  $("saved-config").replaceChildren(option("", "Choose configuration…"));
  (await api("configs")).forEach((c) => $("saved-config").append(option(c.id, c.name)));
  $("saved-config").value = configId || selected;
}
async function saveConfig(duplicate = false) {
  const saved = await api("configs", { id: duplicate ? null : configId, config, duplicate });
  config = saved.config;
  configId = saved.id;
  await refreshCatalog();
  renderConfig();
  await refreshConfigs();
  notice(
    duplicate
      ? "Configuration duplicated with independent personas."
      : "Configuration saved. Every player has an independent persona file.",
  );
  return saved;
}
async function refreshCatalog() {
  catalog = await api("personas");
  renderLibrary();
}
function renderLibrary() {
  $("persona-library").replaceChildren();
  catalog
    .filter((p) => p.builtin || !p.ref.startsWith("players/"))
    .forEach((p) => {
      const card = el("article", undefined, "panel");
      card.append(el("small", p.builtin ? "BUILT-IN TEMPLATE" : "CUSTOM PERSONA"), el("h3", p.name));
      card.append(btn(p.builtin ? "Preview & customize" : "Edit persona", () => openPersona(p.ref)));
      $("persona-library").append(card);
    });
}
function getSection(text, section) {
  const escaped = section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    text
      .match(new RegExp("^## " + escaped + "\\s*\\n([\\s\\S]*?)(?=^## |$(?![\\s\\S]))", "m"))?.[1]
      ?.trim() || ""
  );
}
function setSection(text, section, value) {
  const start = text.indexOf("## " + section + "\n");
  if (start < 0) return text + "\n\n## " + section + "\n" + value + "\n";
  const next = text.indexOf("\n## ", start + 4);
  return text.slice(0, start) + "## " + section + "\n" + value + "\n" + (next < 0 ? "" : text.slice(next));
}
function renderGuided() {
  const text = $("persona-markdown").value;
  $("guided-editor").replaceChildren();
  field($("guided-editor"), "Persona name", text.match(/^# (.+)$/m)?.[1] || "", (v) => {
    $("persona-markdown").value = $("persona-markdown").value.replace(/^# .*$/m, "# " + v);
  });
  sections.forEach((s) => {
    const label = el("label", s),
      area = el("textarea");
    area.rows = 4;
    area.value = getSection(text, s);
    area.oninput = () => {
      $("persona-markdown").value = setSection($("persona-markdown").value, s, area.value);
    };
    label.append(area);
    $("guided-editor").append(label);
  });
}
function renderPreview() {
  const article = $("persona-preview");
  article.replaceChildren();
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) {
      article.append(el("p", paragraph.join("\n")));
      paragraph = [];
    }
  };
  for (const line of $("persona-markdown").value.split("\n")) {
    if (line.startsWith("# ")) {
      flush();
      article.append(el("h1", line.slice(2)));
    } else if (line.startsWith("## ")) {
      flush();
      article.append(el("h2", line.slice(3)));
    } else if (!line.trim()) flush();
    else paragraph.push(line);
  }
  flush();
}
function editorTab(mode) {
  editorMode = mode;
  $("guided-editor").hidden = mode !== "guided";
  $("markdown-editor").hidden = mode !== "markdown";
  $("persona-preview").hidden = mode !== "preview";
  if (mode === "guided") renderGuided();
  if (mode === "preview") renderPreview();
}
async function openPersona(ref, player = null) {
  editingRef = ref;
  editingPlayer = player;
  const data = await api("persona?ref=" + encodeURIComponent(ref));
  $("persona-markdown").value = data.text;
  $("persona-title").textContent = player ? "Edit this player’s persona" : "Persona workshop";
  editorTab("guided");
  $("persona-dialog").showModal();
}
async function savePersona(copy = false) {
  const shared = editingPlayer && config.players.filter((p) => p.persona === editingRef).length > 1;
  const newCopy = copy || !editingRef || editingRef.startsWith("builtin:") || shared;
  const ref = newCopy ? (editingPlayer ? "players/" + crypto.randomUUID() + ".md" : null) : editingRef;
  const saved = await api("personas", { text: $("persona-markdown").value, ref });
  if (editingPlayer) config.players.find((p) => p.id === editingPlayer).persona = saved.ref;
  editingRef = saved.ref;
  await refreshCatalog();
  renderPlayers();
  $("persona-dialog").close();
  notice("Persona saved as Markdown.");
}
async function refreshRuns() {
  const runs = await api("runs");
  $("run-list").replaceChildren();
  if (!runs.length)
    $("run-list").append(el("p", "No runs yet. Assemble a town and start your first game.", "muted"));
  runs.forEach((r) => {
    const card = el("article", undefined, "panel");
    card.append(
      el("small", `${r.status} · ${new Date(r.created).toLocaleString()}`),
      el("h3", r.name),
      el("p", r.result?.reason || "Game in progress", "muted"),
      btn("Open replay", () => openRun(r.id)),
    );
    $("run-list").append(card);
  });
}
async function openRun(id, manual = false) {
  stopPlayback();
  $("unit").value = "event";
  selectedRun = id;
  follow = true;
  cursor = 0;
  $("event-filter").value = "all";
  tab("viewer");
  $("perspective").value = manual ? "omniscient" : "public";
  if (manual) $("event-filter").value = "turns";
  await updateRun(true);
  if (poll) clearInterval(poll);
  poll = null;
  if (runData.status === "running") poll = setInterval(() => updateRun(false, true).catch((e) => notice(e.message, true)), 700);
}
let renderedView;
async function updateRun(initial = false, polling = false) {
  if (!selectedRun) return;
  const id = selectedRun,
    view = $("perspective").value;
  const data = await api(`runs/${id}?view=${encodeURIComponent(view)}`);
  if (id !== selectedRun || view !== $("perspective").value) return;
  // Preserve scroll position in long bubbles and expanded entries while waiting for a model.
  if (polling && renderedView === view && runData?.id === id && data.status === "running" &&
      data.paused === runData.paused && data.events.length === runData.events.length &&
      data.turn?.waiting === runData.turn?.waiting) return;
  renderedView = view;
  runData = data;
  if (initial) {
    $("perspective").replaceChildren(option("public", "Public view"), option("omniscient", "Storyteller"));
    data.players.forEach((p) => $("perspective").append(option(p.id, p.name)));
    $("perspective").value = view;
  }
  if (follow) cursor = data.events.length;
  else cursor = Math.min(cursor, data.events.length);
  renderRun();
  if (data.status !== "running" && poll) {
    clearInterval(poll);
    poll = null;
  }
}
function eventText(event) {
  const d = event.data,
    name = (id) => runData.players.find((p) => p.id === id)?.name || id;
  switch (event.kind) {
    case "setup":
      return `${d.players.length} players take their seats.`;
    case "phase":
      return `${d.phase === "night" ? "Night" : "Day"} ${d.day}`;
    case "message":
      return `${name(d.player)}${d.target ? " → " + name(d.target) : ""}: ${d.text}`;
    case "nomination":
      return `${name(d.nominator)} nominates ${name(d.nominee)}.`;
    case "ballot":
      return Object.entries(d.votes).map(([voter, target]) => name(voter) + " → " + name(target)).join(" · ");
    case "vote":
      return (
        `${d.tally} votes for ${name(d.nominee)} (needs ${d.threshold}). ${d.block ? name(d.block) + " is on the block." : "No player on the block."}\n` +
        Object.entries(d.votes)
          .map(([p, v]) => `${name(p)}: ${v ? "yes" : "no"}`)
          .join(" · ")
      );
    case "dawn":
      return (d.deaths.length ? `Dawn: ${d.deaths.map(name).join(", ")} died in the night.` : "Dawn: nobody died.") + (d.resurrected?.length ? ` Returned to life: ${d.resurrected.map(name).join(", ")}.` : "");
    case "resurrection": return `${name(d.player)} returns to life.`;
    case "survived": return `${name(d.player)} survives execution.`;
    case "alignment": return `${name(d.player)} is now ${d.alignment}.`;
    case "gossip": return `${name(d.player)} publicly gossips: ${d.text}`;
    case "moonchild": return `${name(d.player)} chooses ${name(d.target)} as the Moonchild.`;
    case "death":
      return `${name(d.player)} died (${d.cause}).`;
    case "execution":
      return `${name(d.player)} is executed.`;
    case "information":
      return `${name(d.player)} · ${roleName(d.ability)}: ${formatValue(d.value)}`;
    case "transformation":
      return `${name(d.player)} becomes ${roleName(d.role)}.`;
    case "role":
      return `${name(d.player)}: ${d.role.replaceAll("_", " ")} · ${d.alignment}`;
    case "slayer":
      return `${name(d.player)} claims a Slayer shot at ${name(d.target)}.`;
    case "no_execution":
      return "The day ends without an execution.";
    case "result":
      return `${d.winner ? d.winner.toUpperCase() + " wins." : "Interrupted."} ${d.reason}`;
    default:
      return JSON.stringify(d, null, 2);
  }
}
function playerName(id) {
  return runData.players.find((p) => p.id === id)?.name || id || "Town";
}
function roleName(id) {
  return roles.find((r) => r.id === id)?.name || id?.replaceAll("_", " ") || "Hidden role";
}
function formatValue(value) {
  if (Array.isArray(value)) return value.length ? value.map(formatValue).join(", ") : "none";
  if (value && typeof value === "object") return Object.entries(value).map(([k, v]) => `${k.replaceAll("_", " ")}: ${formatValue(v)}`).join(" · ");
  return runData.players.some((p) => p.id === value) ? playerName(value) : String(value);
}
const playerColors = ["#9dbfff", "#e5a4d0", "#8dd4bf", "#eab783", "#bcb0ff", "#a6ce8b", "#85cddd", "#f1a69e", "#d5c278", "#b6bfda", "#c4a0c8", "#c2d8b0", "#9ec7ce", "#e2bbb5", "#b6b1e2"];
function playerColor(id) {
  return playerColors[Math.max(0, runData.players.findIndex((p) => p.id === id)) % playerColors.length];
}
function playerAvatar(id, label) {
  const seat = runData.players.findIndex((p) => p.id === id) + 1;
  const avatar = el("span", runData.players[seat - 1]?.icon || icons[seat - 1] || label, "avatar speaker-avatar");
  avatar.style.setProperty("--speaker-color", playerColor(id));
  avatar.setAttribute("aria-label", `Seat ${seat}: ${playerName(id)}`);
  return avatar;
}
const tones = {
  nomination: "vote", vote: "vote", ballot: "vote",
  execution: "danger", death: "danger",
  role: "private", information: "private", alignment: "private", transformation: "private",
  action: "log", usage: "log", grimoire: "log", recovery: "log", fallback: "log",
};
function tone(e) {
  if (e.kind === "message") return e.data.target ? "whisper" : "speech";
  if (e.kind === "dawn" && e.data.deaths.length) return "danger";
  return tones[e.kind] || "town";
}
function decisionLabel(data) {
  const action = data.action || {};
  const what = action.type === "vote" && typeof action.yes === "boolean"
    ? (action.yes ? "votes yes" : "votes no")
    : String(action.type || data.kind || "decision").replaceAll("_", " ");
  return playerName(data.player) + " · " + what + (action.target ? " → " + playerName(action.target) : "");
}
function renderEvent(e) {
  const d = e.data, message = e.kind === "message";
  const actor = message ? d.player : e.kind === "nomination" ? d.nominator : ["slayer", "gossip", "moonchild"].includes(e.kind) ? d.player : null;
  const privateNotice = ["information", "role", "transformation", "alignment"].includes(e.kind);
  const recipient = message ? (d.target ? playerName(d.target) : "Everyone") : privateNotice ? playerName(d.player) : ["action", "usage", "recovery", "fallback", "grimoire"].includes(e.kind) ? "Private record" : "Everyone";
  const article = el("article", undefined, `event chat-event ${e.kind} ${actor ? "player-event" : "gm-event"}${message && d.target ? " whisper" : ""}`);
  article.dataset.event = e.seq;
  article.dataset.tone = tone(e);
  article.dataset.speaker = actor || "game-master";
  article.dataset.recipient = message ? d.target || "everyone" : privateNotice ? d.player : "everyone";
  article.style.setProperty("--speaker-color", actor ? playerColor(actor) : "#d7b56d");
  const head = el("div", undefined, "message-heading");
  head.append(actor ? playerAvatar(actor) : el("span", "GM", "avatar gm-avatar"));
  const identity = el("div", undefined, "message-identity");
  const route = el("div", undefined, "message-route");
  route.append(el("strong", actor ? playerName(actor) : "Game Master"), el("span", ` → ${recipient}`, "recipient"));
  identity.append(route, el("small", `${e.phase === "setup" ? "Setup" : `${e.phase === "night" ? "Night" : "Day"} ${e.day}`} · #${e.seq}`, "meta"));
  head.append(identity, el("span", message ? (d.target ? "Private whisper" : "Public speech") : privateNotice ? "Private information" : e.kind.replaceAll("_", " "), "message-badge"));
  article.append(head);
  if (["action", "usage", "grimoire", "recovery", "fallback"].includes(e.kind)) {
    article.classList.add("technical");
    const detail = el("details");
    const title = e.kind === "action" ? decisionLabel(d) : `Inspect ${e.kind}`;
    detail.append(el("summary", title), el("pre", eventText(e)));
    article.append(detail);
  } else article.append(el("p", message ? d.text : eventText(e), "message-body"));
  return article;
}
// Use only the selected perspective's events, up to the replay cursor.
function renderBubble(event) {
  if (!event) return;
  const {kind, data} = event;
  const speaker = kind === "nomination" ? data.nominator :
    ["message", "gossip", "slayer", "moonchild"].includes(kind) ? data.player : null;
  const bubble = el("aside", "", "speech-bubble");
  bubble.dataset.tone = tone(event);
  bubble.setAttribute("role", "status");
  const heading = speaker ? playerName(speaker) : kind === "action" ? "Decision" : "Game Master";
  const target = kind === "message" && data.target ? " · Whisper → " + playerName(data.target) : "";
  const text = kind === "message" ? data.text :
    kind === "action" ? decisionLabel(data) :
    tone(event) === "log" ? kind.replaceAll("_", " ") : eventText(event);
  const content = el("p", text);
  bubble.append(el("strong", heading + target), content);
  if (speaker) {
    bubble.dataset.speaker = speaker;
    bubble.classList.add("spoken");
  }
  $("seating").append(bubble);
  if (content.scrollHeight > content.clientHeight) content.tabIndex = 0;
  positionBubble();
}
function positionBubble() {
  const table = $("seating"), bubble = table.querySelector(".spoken");
  if (!bubble || !table.clientWidth) return;
  const seat = [...table.querySelectorAll(".seat")].find(node => node.dataset.player === bubble.dataset.speaker);
  if (!seat) return;
  seat.classList.add("speaking");
  const frame = table.getBoundingClientRect(), avatar = seat.querySelector(".avatar").getBoundingClientRect();
  const x = avatar.left + avatar.width / 2 - frame.left;
  const left = Math.max(10, Math.min(x - bubble.offsetWidth / 2, frame.width - bubble.offsetWidth - 10));
  bubble.style.left = left + "px";
  bubble.style.top = (avatar.top - frame.top - 14) + "px";
  bubble.style.setProperty("--tail", (x - left) + "px");
}
new ResizeObserver(positionBubble).observe($("seating"));
$("toggle-chat").onclick = () => {
  const collapsed = !$("chat-panel").hidden;
  const button = $("toggle-chat");
  const label = collapsed ? "Show chat" : "Minimize chat";
  button.title = collapsed ? label : "Minimize chat and show speech bubbles";
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-expanded", String(!collapsed));
  button.querySelector("span").hidden = !collapsed;
  $("board-header").hidden = !collapsed;
  (collapsed ? $("board-header") : $("chat-panel").querySelector(".section-heading")).append($("chat-tools"));
  $("chat-panel").hidden = collapsed;
  button.closest(".viewer-layout").classList.toggle("focused", collapsed);
  renderRun();
  if (!collapsed) $("timeline").scrollTop = $("timeline").scrollHeight;
  button.focus({preventScroll: true});
  if (window.innerWidth <= 850) $("viewer").scrollIntoView();
};
function renderGameContext(events, state) {
  const script = runData.script || "trouble_brewing";
  const scriptInfo = scripts.find((s) => s.id === script);
  const palermo = script === "mestecko_palermo";
  const bmr = script === "bad_moon_rising";
  const sv = script === "sects_and_violets";
  const scenario = $("scenario");
  if (scenario.dataset.script !== script) {
    scenario.dataset.script = script;
    scenario.replaceChildren();
    scenario.append(el("p", "THE SCENARIO", "eyebrow"), el("h2", scriptInfo?.name || script), el("p", sv ? "Information can turn against you. Untangle false clues, rival twins, and cursed nominations while hunting the Demon." : bmr ? "Deaths can deceive. Test claims against unexpected survival, multiple night deaths, and resurrection. Find which Demon is haunting the town." : "A Demon hides among the townsfolk. Discuss your information, question claims, nominate suspects, and vote before night falls.", "muted"));
    const objectives = el("div", undefined, "objectives");
    objectives.append(el("p", sv ? "GOOD · Eliminate the Demon and break any active living Evil Twin pair. Execute carefully." : bmr ? "GOOD · Eliminate the Demon. Beware the Zombuul’s apparent death and the Mastermind’s extra day." : "GOOD · Eliminate the Demon. A healthy Mayor can also win with three alive and no execution."), el("p", sv ? "EVIL · Keep a Demon alive at two living players, get the good twin executed, or let a day pass without execution while Vortox is active." : bmr ? "EVIL · Reach two actually living players. On the Mastermind’s extra day, an executed player’s team loses." : "EVIL · Survive until only two players live, or have a healthy Saint executed."));
    scenario.append(objectives);
    if (palermo) scenario.replaceChildren(el("h2", scriptInfo.name), el("p", "Town wins by voting out all Mafia. Mafia wins at parity. At night the Mafia picks a victim and the Detective investigates. Only survivors speak and vote. A tie spares everyone."));

  }
  const gm = $("game-master");
  const announcement = events.findLast((e) => ["setup", "phase", "dawn", "nomination", "ballot", "vote", "execution", "no_execution", "result"].includes(e.kind));
  const heading = el("div", undefined, "message-heading");
  const identity = el("div");
  identity.append(el("h2", "Game Master / Storyteller"), el("small", "Automated rules & announcements", "muted"));
  heading.append(el("span", "GM", "avatar gm-avatar"), identity);
  gm.replaceChildren(heading, el("p", announcement ? eventText(announcement) : "The town is taking its seats.", "gm-announcement"));
  gm.append(el("small", "Runs night abilities, delivers private information, counts votes, and checks victory.", "muted"));
  const roster = $("role-roster"), view = $("perspective").value;
  roster.replaceChildren(el("h2", view === "omniscient" ? "The grimoire · assigned roles" : "Players & visible roles"));
  roster.append(el("p", view === "omniscient" ? "Storyteller view reveals actual roles at this point in the replay." : "Other players’ roles are hidden. Claims in conversation may be bluffs. Switch to Storyteller view to inspect all roles.", "help"));
  if (view !== "omniscient") roster.append(btn("Reveal all roles · Storyteller view", async () => {
    stopPlayback();
    $("perspective").value = "omniscient";
    follow = true;
    await updateRun();
  }));
  Object.values(state).forEach((p) => {
    const role = roles.find((r) => r.id === p.role), row = el("div", undefined, "roster-row");
    const body = el("div");
    body.append(el("strong", p.name), el("small", `${role ? `${role.name} · ${role.team}${p.alignment ? ` · ${p.alignment}` : ""}` : "Hidden role"} · ${p.alive ? "Alive" : p.actually_alive && view === "omniscient" ? "Registers dead; actually alive" : "Dead"}`, `roster-role ${p.alignment || role?.team || ""}`));
    body.append(el("small", [p.provider, p.model].join(" · "), "muted"));
    if (!p.alive && !palermo) body.append(el("small", p.dead_vote ? "Dead vote available" : "Dead vote spent", "help"));
    if (role) body.append(el("p", role.ability, "help"));
    row.append(playerAvatar(p.id), body);
    roster.append(row);
  });
  const guide = $("role-guide");
  if (guide.dataset.script !== script) {
    guide.dataset.script = script;
    guide.replaceChildren();
    $("role-guide-title").textContent = `${scriptInfo?.name || script} · character guide`;
    guide.append(el("p", sv ? "Full Sects & Violets reference, including bluff options. The current engine supports the fixed ten-player example roster; it does not implement other character abilities yet." : "All possible characters in this script; this list does not reveal which are in play.", "help"));
    for (const team of palermo ? ["town", "mafia"] : ["townsfolk", "outsider", "minion", "demon"]) {
      guide.append(el("h3", team === "town" || team === "townsfolk" || team === "outsider" ? `${team} · Good` : `${team} · Evil`, "team-heading"));
      roles.filter((r) => r.team === team && scriptInfo?.roles.includes(r.id)).forEach((r) => {
        const card = el("div", undefined, "guide-role");
        card.append(el("strong", r.name), el("p", r.ability, "help"));
        guide.append(card);
      });
    }
  }
}
function renderRun() {
  const d = runData;
  if (!d) return;
  const events = d.events.slice(0, cursor),
    last = events.at(-1),
    result = events.findLast((e) => e.kind === "result");
  $("run-title").textContent = d.name;
  const status = d.turn?.waiting ? "PAUSED" : d.status.toUpperCase();
  $("run-status").textContent = [scripts.find(s => s.id === d.script)?.name, status].join("   /   ");
  $("run-status").title = d.id;
  $("stop-run").hidden = $("run-controls").hidden = d.paused === undefined;
  $("live").textContent = d.status === "running" ? "Live" : "Latest";
  $("pause-run").textContent = d.paused ? "Resume game" : "Pause game";
  $("step-run").hidden = !d.paused;
  $("step-run").disabled = !d.turn?.waiting;
  $("turn-status").textContent = d.turn
    ? (d.turn.waiting ? "Paused" : "Running") + " · #" + d.turn.number + " · " + playerName(d.turn.player) + " · " + d.turn.kind
    : d.paused ? "Switch to Storyteller to step private decisions" : "Game running";
  $("unit").lastElementChild.disabled = $("perspective").value !== "omniscient";
  if ($("unit").lastElementChild.disabled && $("unit").value === "decision") $("unit").value = "event";
  $("result-banner").hidden = !result;
  $("result-banner").textContent = result ? eventText(result) : "";
  $("scrubber").max = d.events.length;
  $("scrubber").value = cursor;
  $("position").textContent = `${cursor} / ${d.events.length} events`;
  $("phase-label").textContent = "Replay";
  const state = Object.fromEntries(
    d.players.map((p) => [p.id, { ...p, alive: true, dead_vote: true, role: null }]),
  );
  for (const e of events) {
    const v = e.data;
    if (e.kind === "death" && state[v.player]) state[v.player].alive = false;
    if (e.kind === "dawn")
      v.deaths.forEach((id) => {
        if (state[id]) state[id].alive = false;
      });
    if (e.kind === "resurrection" && state[v.player]) {
      state[v.player].alive = true;
      state[v.player].actually_alive = true;
      state[v.player].dead_vote = true;
    }
    if (e.kind === "dawn") (v.resurrected || []).forEach((id) => {
      if (state[id]) { state[id].alive = true; state[id].dead_vote = true; }
    });
    if (e.kind === "alignment" && state[v.player]) state[v.player].alignment = v.alignment;
    if (e.kind === "transformation" && state[v.player]) state[v.player].role = v.role;
    if (e.kind === "role" && state[v.player]) {
      // The Drunk's private role notice is not their actual Storyteller identity.
      if ($("perspective").value !== "omniscient" || !state[v.player].role) {
        state[v.player].role = v.role;
        state[v.player].alignment = v.alignment;
      }
    }
    if (e.kind === "grimoire") v.players.forEach((p) => Object.assign(state[p.id], p));
    if (e.kind === "vote")
      Object.entries(v.votes).forEach(([id, yes]) => {
        if (yes && !state[id].alive) state[id].dead_vote = false;
      });
  }
  $("seating").classList.toggle("dense", d.players.length > 10);
  $("seating").replaceChildren();
  const center = el("div", "", "table-center");
  const night = last?.phase === "night";
  const phase = !last || last.phase === "setup" ? "Setup" : (night ? "Night " : "Day ") + last.day;
  center.append(el("span", night ? "☾" : "☀"), phase);
  center.append(el("small", `${Object.values(state).filter((p) => p.alive).length} alive`));
  $("seating").append(center);
  Object.values(state).forEach((p, i) => {
    const angle = (2 * Math.PI * i) / d.players.length - Math.PI / 2,
      seat = el("div", undefined, "seat" + (p.alive ? "" : " dead"));
    seat.style.left = `${50 + 38 * Math.cos(angle)}%`;
    seat.style.top = `${50 + 35 * Math.sin(angle)}%`;
    seat.dataset.player = p.id;
    seat.append(
      playerAvatar(p.id, p.alive ? String(i + 1) : "†"),
      el("strong", p.name),
    );
    if (p.role) seat.append(el("small", p.role.replaceAll("_", " "), "role"));
    seat.title = [p.name, p.provider, p.model, p.alive ? "Alive" : "Dead"].join(" · ");
    if (d.turn?.player === p.id && follow) seat.classList.add("current");
    $("seating").append(seat);
  });
  renderGameContext(events, state);
  const filter = $("event-filter").value;
  const timeline = $("timeline");
  if ($("chat-panel").hidden) {
    timeline.replaceChildren();
    renderBubble(events.findLast(e => matchesFilter(e, filter)));
  } else {
    renderTimeline(events, filter);
  }
  $("usage").hidden = !d.usage;
  if (d.usage) {
    $("usage").replaceChildren(el("h2", "Usage"));
    const visibleUsage = new Map(events.filter(e => e.kind === "usage").map(e => [e.data.player, e.data]));
    for (const [id, u] of Object.entries(d.usage)) {
      const current = cursor === d.events.length ? u : visibleUsage.get(id);
      if (!current) continue;
      $("usage").append(
        el(
          "p",
          `${state[id].name}: ${current.input_tokens + current.output_tokens} tokens${current.estimated ? " (estimated)" : ""} · ${current.requests} requests · ${typeof current.cost !== "number" ? "cost unavailable" : "$" + current.cost.toFixed(4)}`,
        ),
      );
    }
  }
}
function renderTimeline(events, filter) {
  const timeline = $("timeline");
  const expanded = new Set([...timeline.querySelectorAll(".event:has(details[open])")].map((node) => node.dataset.event));
  const oldScroll = timeline.scrollTop;
  const atBottom = timeline.scrollHeight - timeline.clientHeight - oldScroll < 60;
  timeline.replaceChildren();
  events.filter(e => matchesFilter(e, filter))
    .forEach((e) => {
      const article = renderEvent(e);
      if (expanded.has(article.dataset.event) && article.querySelector("details")) article.querySelector("details").open = true;
      timeline.append(article);
    });
  if (!timeline.childElementCount) timeline.append(el("p", "No events in this view yet.", "muted"));
  timeline.scrollTop = oldScroll;
  if ((follow && atBottom) || playback) $("timeline").scrollTop = $("timeline").scrollHeight;
}
function matchesFilter(e, filter) {
  const technical = ["action", "usage", "grimoire", "recovery", "fallback"];
  if (filter === "all" || filter === "turns") {
    if (e.kind === "action") return filter === "turns";
    return !technical.includes(e.kind) && e.kind !== "role";
  }
  return filter === "audit" || (filter === "gm" && !["message", "nomination", "slayer", "gossip", "moonchild", ...technical].includes(e.kind)) || e.kind === filter || (filter === "vote" && e.kind === "ballot") || (filter === "death" && e.kind === "dawn");
}
function moveCursor(direction) {
  const events = runData.events, unit = $("unit").value;
  if (unit === "decision") {
    // Include all consequences up to the first usage event of the next turn.
    const stops = [0];
    let acted = false;
    events.forEach((event, index) => {
      if (event.kind === "action") acted = true;
      if (acted && event.kind === "usage") {
        stops.push(index);
        acted = false;
      }
    });
    stops.push(events.length);
    cursor = direction > 0 ? stops.find(i => i > cursor) ?? events.length : stops.findLast(i => i < cursor) ?? 0;
  } else {
    let next = cursor + direction;
    while (next > 0 && next <= events.length) {
      const event = events[next - 1];
      if (unit === "phase" ? event.kind === "phase" : matchesFilter(event, $("event-filter").value)) break;
      next += direction;
    }
    cursor = Math.max(0, Math.min(events.length, next));
  }
  renderRun();
  $("timeline").scrollTop = $("timeline").scrollHeight;
}
function stopPlayback() {
  if (playback) clearInterval(playback);
  playback = null;
  $("play").textContent = "Play";
}
function startPlayback() {
  follow = false;
  if (cursor >= runData.events.length) cursor = 0;
  $("play").textContent = "Pause";
  playback = setInterval(
    () => {
      moveCursor(1);
      if (cursor >= runData.events.length) stopPlayback();
    },
    Number($("speed").value),
  );
}

for (const [id, path] of Object.entries(bindings))
  $(id).addEventListener("change", () => {
    const n = $(id),
      parent = path.slice(0, -1).reduce((o, k) => o[k], config);
    parent[path.at(-1)] = n.type === "checkbox" ? n.checked : (n.type === "number" || id === "godfather-outsiders") ? Number(n.value) : n.value;
  });
$("script").addEventListener("change", () => {
  const defaultNames = ["Trouble in Ravenswood", ...scripts.map(s => s.name)];
  if (defaultNames.includes(config.name)) config.name = scripts.find(s => s.id === config.script).name;
  if (config.script === "sects_and_violets") {
    config.roles = null;
    $("player-count").value = 10;
    $("player-count").onchange();
    renderConfig();
    return;
  }
  config.roles = null;
  renderConfig();
});
$("defaults-editor").addEventListener("change", renderPlayers);
$("player-count").onchange = () => {
  const mix = currentPreset() === "mix";
  const count = Math.max(5, Math.min(15, Number($("player-count").value) || 7));
  $("player-count").value = count;
  while (config.players.length < count) {
    let i = 1;
    while (config.players.some((p) => p.id === "p" + i)) i++;
    const templates = catalog.filter(item => item.builtin);
    const template = templates.find(item => !config.players.some(p => p.persona === item.ref)) || templates[(i - 1) % templates.length];
    const model = mix ? {model: piModels[config.players.length % piModels.length]} : {};
    config.players.push({ id: "p" + i, name: "Player " + i, persona: template.ref, model });
  }
  config.players.length = count;
  if (config.roles) config.roles.length = count;
  renderPlayers();
};
$("manual-roles").onchange = () => {
  config.roles = $("manual-roles").checked ? config.players.map(() => "") : null;
  renderPlayers();
};
$("save-config").onclick = task(() => saveConfig());
$("duplicate-config").onclick = task(() => {
  config.name += " (copy)";
  return saveConfig(true);
});
$("load-config").onclick = task(async () => {
  const id = $("saved-config").value;
  if (!id) throw new Error("Choose a saved configuration first.");
  config = await api("configs/" + id);
  configId = id;
  renderConfig();
  $("saved-dialog").close();
  notice("Configuration loaded.");
});
$("export-config").onclick = task(async () => {
  await saveConfig();
  download("clocktower-config.json", config);
});
$("import-config").onchange = task(async (e) => {
  if (!e.target.files[0]) return;
  const value = JSON.parse(await e.target.files[0].text());
  config = (await api("validate", value)).config;
  configId = null;
  renderConfig();
  $("saved-dialog").close();
  notice("Configuration imported.");
});
$("validate").onclick = task(async () => {
  await api("validate", config);
  notice("Configuration and persona references are valid.");
});
document.querySelectorAll("[data-open]").forEach(button => {
  button.onclick = () => $(button.dataset.open).showModal();
});
document.querySelectorAll(".close").forEach(button => {
  button.onclick = () => button.closest("dialog").close();
});
document.querySelectorAll("[data-settings]").forEach(button => {
  button.onclick = () => {
    document.querySelectorAll("[data-settings]").forEach(other => {
      other.classList.toggle("active", other === button);
      $(other.dataset.settings).hidden = other !== button;
    });
  };
});
for (const [id, delta] of [["fewer", -1], ["more", 1]]) {
  $(id).onclick = () => {
    $("player-count").value = config.players.length + delta;
    $("player-count").onchange();
  };
}
$("preset").onchange = () => {
  const selected = $("preset").value;
  if (selected === "custom") {
    document.querySelector('[data-settings="models"]').click();
    $("settings-dialog").showModal();
    syncPreset();
    return;
  }
  if (currentPreset() === "custom" && !confirm("Replace custom model settings for all players?")) {
    syncPreset();
    return;
  }
  config.defaults = selected === "demo"
    ? {provider: "mock", model: "demo", generation: {}, context_tokens: 16000, max_output_tokens: 512, timeout_seconds: 45}
    : structuredClone(piDefaults);
  config.players.forEach((p, i) => p.model = selected === "mix" ? {model: piModels[i % piModels.length]} : {});
  renderConfig();
};
$("pi-preset").onclick = () => {
  Object.assign(config.defaults, structuredClone(piDefaults));
  config.limits.action_retries = 1;
  config.conversations.max_message_chars = 500;
  renderConfig();
  notice("Pi defaults applied. Individual player overrides are preserved.");
};
$("manual-launch").onclick = task(async () => {
  await saveConfig();
  const run = await api("runs?paused=true", config);
  await openRun(run.id, true);
});
async function controlRun(command) {
  $("step-run").disabled = true;
  await api("runs/" + selectedRun + "/" + command, {});
  follow = true;
  stopPlayback();
  await updateRun();
}
$("pause-run").onclick = task(() => controlRun(runData.paused ? "resume" : "pause"));
$("step-run").onclick = task(() => controlRun("step"));
$("launch").onclick = task(async () => {
  await saveConfig();
  const run = await api("runs", config);
  await openRun(run.id);
});
$("new-persona").onclick = task(() => openPersona("builtin:analyst"));
$("close-persona").onclick = () => $("persona-dialog").close();
$("persona-form").onsubmit = task(async (e) => {
  e.preventDefault();
  await savePersona();
});
$("copy-persona").onclick = task(() => savePersona(true));
$("import-persona").onchange = task(async (e) => {
  if (e.target.files[0]) {
    $("persona-markdown").value = await e.target.files[0].text();
    editingRef = null;
    editorTab(editorMode);
  }
});
$("refresh-runs").onclick = task(refreshRuns);
$("perspective").onchange = task(async () => {
  stopPlayback();
  follow = true;
  await updateRun();
});
$("event-filter").onchange = renderRun;
$("stop-run").onclick = task(async () => {
  await api(`runs/${selectedRun}/stop`, {});
  await updateRun();
});
$("export-full-run").onclick = task(async () => {
  download(`clocktower-run-${selectedRun}.json`, await api(`runs/${selectedRun}/export`));
  notice("Full game exported, including hidden roles and private messages.");
});
$("import-run").onchange = task(async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 50 * 1024 * 1024) throw new Error("Archive exceeds 50 MiB.");
    const imported = await api("runs/import", JSON.parse(await file.text()));
    await refreshRuns();
    await openRun(imported.id);
    notice("Game imported as a new replay. No model calls were started.");
  } finally { event.target.value = ""; }
});
$("download-run").onclick = () =>
  download(`clocktower-${selectedRun}-${$("perspective").value}.json`, runData);
$("scrubber").oninput = () => {
  stopPlayback();
  follow = false;
  cursor = Number($("scrubber").value);
  renderRun();
};
$("rewind").onclick = () => {
  stopPlayback();
  follow = false;
  cursor = 0;
  renderRun();
};
$("step").onclick = () => {
  stopPlayback();
  follow = false;
  moveCursor(1);
};
$("previous").onclick = () => {
  stopPlayback();
  follow = false;
  moveCursor(-1);
};
$("unit").onchange = () => {
  if ($("unit").value === "decision") $("event-filter").value = "turns";
  renderRun();
};
$("live").onclick = () => {
  stopPlayback();
  follow = true;
  cursor = runData.events.length;
  renderRun();
};
$("play").onclick = () => {
  if (playback) stopPlayback();
  else startPlayback();
};
$("speed").onchange = () => {
  if (playback) {
    stopPlayback();
    startPlayback();
  }
};
document.querySelectorAll("[data-tab]").forEach(
  (n) =>
    (n.onclick = task(async () => {
      tab(n.dataset.tab);
      if (n.dataset.tab === "runs") await refreshRuns();
      if (n.dataset.tab === "personas") await refreshCatalog();
    })),
);
document.querySelectorAll("[data-editor]").forEach((n) => (n.onclick = () => editorTab(n.dataset.editor)));
try {
  const data = await api("bootstrap");
  einfraAvailable = data.credentials.einfra;
  $("pi-status").textContent = data.credentials.einfra ? "e-INFRA token available" : "Start with --pi-einfra web or set E_INFRA_API_TOKEN";
  config = data.config;
  catalog = data.personas;
  roles = data.roles;
  scripts = data.scripts;
  sections = data.sections;
  renderConfig();
  renderLibrary();
  await refreshConfigs();
} catch (error) {
  notice(error.message, true);
}
