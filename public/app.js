// Tornos Remote mobile/browser client (zero-dependency ESM).

const $ = (id) => document.getElementById(id);

const els = {
  workspaceName: $("workspace-name"),
  statusPill: $("status-pill"),
  statusText: $("status-text"),
  logoutBtn: $("logout-btn"),
  authView: $("auth-view"),
  authDesc: $("auth-desc"),
  authForm: $("auth-form"),
  tokenInput: $("token-input"),
  authError: $("auth-error"),
  chatView: $("chat-view"),
  offlineBanner: $("offline-banner"),
  transcript: $("transcript"),
  transcriptInner: $("transcript-inner"),
  emptyState: $("empty-state"),
  editsBadge: $("edits-badge"),
  permissionCard: $("permission-card"),
  composer: $("composer"),
  composerGrip: $("composer-grip"),
  promptInput: $("prompt-input"),
  sendBtn: $("send-btn"),
  stopBtn: $("stop-btn"),
  modelLabel: $("model-label"),
  modelBtn: $("model-btn"),
  ctxBtn: $("ctx-btn"),
  ctxArc: $("ctx-arc"),
  ctxLabel: $("ctx-label"),
  modelSheet: $("model-sheet"),
  modelList: $("model-list"),
  ctxSheet: $("ctx-sheet"),
  ctxSummary: $("ctx-summary"),
  compactBtn: $("compact-btn"),
  sheetTabs: Array.from(document.querySelectorAll(".sheet-tab")),
};

const state = {
  authenticated: false,
  hostOnline: false,
  workspaceName: "",
  modelLabel: "",
  modelKey: null,
  subagentKey: null,
  models: [],
  usage: null,
  modelTab: "chat",
  sheet: null,
  manualHeight: false,
  busy: false,
  compacting: false,
  lastSeq: 0,
  messages: [],
  permission: null,
  editsSummary: null,
  editsOpen: false,
  follow: true,
  ws: null,
  pingTimer: null,
  reconnectTimer: null,
  reconnectAttempt: 0,
};

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function renderMarkdown(src) {
  const text = String(src || "");
  const codeBlocks = [];
  const withPlaceholders = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${esc(code.replace(/\n$/, ""))}</code></pre>`);
    return `\u0000CODE${idx}\u0000`;
  });

  const blocks = withPlaceholders.split(/\n{2,}/);
  const html = blocks
    .map((block) => {
      const trimmed = block.trim();
      if (!trimmed) return "";
      if (/^\u0000CODE\d+\u0000$/.test(trimmed)) return trimmed;
      if (/^#{1,3}\s+/.test(trimmed)) {
        const level = trimmed.match(/^(#+)/)[1].length;
        return `<h${level + 2}>${inlineMd(trimmed.replace(/^#+\s+/, ""))}</h${level + 2}>`;
      }
      const lines = trimmed.split("\n");
      if (lines.every((l) => /^[-*]\s+/.test(l.trim()))) {
        return `<ul>${lines.map((l) => `<li>${inlineMd(l.trim().replace(/^[-*]\s+/, ""))}</li>`).join("")}</ul>`;
      }
      if (lines.every((l) => /^\d+\.\s+/.test(l.trim()))) {
        return `<ol>${lines.map((l) => `<li>${inlineMd(l.trim().replace(/^\d+\.\s+/, ""))}</li>`).join("")}</ol>`;
      }
      if (lines.every((l) => /^>\s?/.test(l.trim()))) {
        return `<blockquote>${lines.map((l) => inlineMd(l.trim().replace(/^>\s?/, ""))).join("<br>")}</blockquote>`;
      }
      return `<p>${lines.map(inlineMd).join("<br>")}</p>`;
    })
    .join("");

  return html.replace(/\u0000CODE(\d+)\u0000/g, (_, i) => codeBlocks[Number(i)] || "");
}

function inlineMd(line) {
  let out = esc(line);
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  out = out.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
  );
  return out;
}

function fmtTokens(n) {
  if (!n) return "0";
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(n);
}

function fmtTurnUsage(tu) {
  if (!tu) return "";
  const prompt = (tu.input || 0) + (tu.cacheRead || 0) + (tu.cacheWrite || 0);
  const parts = [];
  if (prompt > 0) {
    if (tu.cacheRead > 0) {
      const raw = Math.round((tu.cacheRead / prompt) * 100);
      const pct = tu.cacheRead < prompt ? Math.min(99, raw) : raw;
      parts.push(`${fmtTokens(prompt)} in (${pct}% cached)`);
    } else {
      parts.push(`${fmtTokens(prompt)} in`);
    }
  }
  if (tu.output > 0) parts.push(`${fmtTokens(tu.output)} out`);
  if (tu.allSubscription) parts.push("(sub)");
  else if (tu.cost > 0) parts.push(`$${tu.cost < 0.01 ? tu.cost.toFixed(4) : tu.cost.toFixed(2)} USD`);
  return parts.join(" · ");
}

function setStatusUI() {
  els.workspaceName.textContent = state.workspaceName || "";
  els.modelLabel.textContent = state.modelLabel || "Model";
  els.modelBtn.classList.toggle("hidden", !state.models.length);
  renderCtxButton();
  const active = state.busy || state.compacting;
  els.stopBtn.classList.toggle("hidden", !active);
  els.sendBtn.classList.toggle("hidden", active);
  els.sendBtn.disabled = !state.hostOnline || active;
  els.offlineBanner.classList.toggle("hidden", state.hostOnline || !state.authenticated);

  if (!state.authenticated) {
    els.statusPill.className = "status-pill";
    els.statusText.textContent = "Signed out";
  } else if (state.hostOnline) {
    els.statusPill.className = "status-pill online";
    els.statusText.textContent = "Connected";
  } else {
    els.statusPill.className = "status-pill offline";
    els.statusText.textContent = "VS Code offline";
  }
}

function renderEdits() {
  const e = state.editsSummary;
  if (!e || !e.count) {
    els.editsBadge.classList.add("hidden");
    return;
  }
  els.editsBadge.classList.remove("hidden");
  const files = Array.isArray(e.files) ? e.files : [];
  const rows = state.editsOpen
    ? `<div class="edits-list">${files
        .map(
          (f) => `<div class="edits-row">
            <span class="edits-path" title="${esc(f.path)}">${esc(f.path)}</span>
            <span class="edits-added">+${f.added}</span>
            <span class="edits-removed">−${f.removed}</span>
          </div>`,
        )
        .join("")}</div>`
    : "";
  els.editsBadge.innerHTML = `<button class="edits-head" type="button" aria-expanded="${
    state.editsOpen ? "true" : "false"
  }">
    <svg class="edits-chevron${state.editsOpen ? "" : " collapsed"}" viewBox="0 0 16 16" width="10" height="10" aria-hidden="true">
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
    </svg>
    <span>Edits</span>
    <span class="edits-count">· ${e.count} ${e.count === 1 ? "file" : "files"}</span>
    <span class="edits-added">+${e.added}</span>
    <span class="edits-removed">−${e.removed}</span>
  </button>${rows}`;
  els.editsBadge.onclick = (ev) => {
    if (ev.target.closest(".edits-row")) return;
    state.editsOpen = !state.editsOpen;
    renderEdits();
  };
}

function renderPermission() {
  const p = state.permission;
  if (!p) {
    els.permissionCard.classList.add("hidden");
    els.permissionCard.innerHTML = "";
    return;
  }
  els.permissionCard.classList.remove("hidden");
  const title = p.label ? `Approval needed (${esc(p.label)})` : `Approval needed: ${esc(p.name)}`;
  const meta = [p.cwd ? `cwd: ${p.cwd}` : "", p.reason || "", p.waiting ? `+${p.waiting} waiting` : ""]
    .filter(Boolean)
    .join(" · ");
  const allowOpt = (p.options || []).find((o) => o.kind === "allow_once") || { id: "allow_once", label: "Allow once" };
  const denyOpt = (p.options || []).find((o) => o.kind === "reject") || { id: "reject", label: "Deny" };

  els.permissionCard.innerHTML = `
    <div class="perm-head">${title}</div>
    <pre class="perm-cmd">${esc(p.command || p.name)}</pre>
    ${meta ? `<div class="perm-meta">${esc(meta)}</div>` : ""}
    <div class="perm-actions">
      <button type="button" class="perm-btn allow" data-dec="allow_once">${esc(allowOpt.label)}</button>
      <button type="button" class="perm-btn deny" data-dec="reject">${esc(denyOpt.label)}</button>
    </div>
  `;
  els.permissionCard.querySelectorAll("button[data-dec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sendUp({ type: "permission", requestId: p.requestId, decision: btn.dataset.dec });
      state.permission = null;
      renderPermission();
    });
  });
}

let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderTranscript();
  });
}

function renderTranscript() {
  els.emptyState.classList.toggle("hidden", state.messages.length > 0 || state.compacting);
  const lastAsstId = [...state.messages].reverse().find((m) => m.role === "assistant")?.id;
  const frag = document.createDocumentFragment();

  for (const m of state.messages) {
    if (m.role === "summary") {
      const div = document.createElement("div");
      div.className = "compaction-divider";
      div.textContent = "Context compacted";
      frag.appendChild(div);
      continue;
    }

    const article = document.createElement("article");
    article.className = `msg ${m.role}`;

    if (m.role === "user") {
      const bubble = document.createElement("div");
      bubble.className = "bubble";
      bubble.textContent = m.text || "";
      article.appendChild(bubble);
      frag.appendChild(article);
      continue;
    }

    const speaker = document.createElement("div");
    speaker.className = "msg-speaker";
    speaker.textContent = "tornos";
    article.appendChild(speaker);

    const blocks = m.blocks || [];
    let renderedAny = false;
    for (const b of blocks) {
      if (b.kind === "thinking") {
        if (!(b.text || "").trim()) continue;
        renderedAny = true;
        const details = document.createElement("details");
        details.className = "thinking-block";
        if (b._open) details.open = true;
        const summary = document.createElement("summary");
        summary.innerHTML = `<svg class="thinking-chevron" viewBox="0 0 16 16" width="10" height="10" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" /></svg><span>${m._done ? "Thought" : "Thinking..."}</span>`;
        const body = document.createElement("div");
        body.className = "thinking-body";
        body.textContent = b.text || "";
        details.appendChild(summary);
        details.appendChild(body);
        article.appendChild(details);
      } else if (b.kind === "text") {
        if (!(b.text || "").trim()) continue;
        renderedAny = true;
        const div = document.createElement("div");
        div.className = "msg-text";
        div.innerHTML = renderMarkdown(b.text);
        article.appendChild(div);
      } else if (b.kind === "tool") {
        renderedAny = true;
        const isRunning = b.status === "running";
        const isErr = b.status === "error" || b.isError;
        const row = document.createElement("div");
        row.className = `tool-row${isErr ? " error" : isRunning ? " running" : ""}`;
        const main = document.createElement("div");
        main.className = "tool-row-main";
        const prog = b.progress ? ` (${b.progress})` : "";
        main.innerHTML = `<span class="tool-name">${esc(b.name)}</span>${esc(b.summary || "")}${esc(prog)}`;
        row.appendChild(main);

        const right = document.createElement("div");
        right.className = "tool-row-right";
        if (isRunning) {
          const spin = document.createElement("span");
          spin.className = "tool-spinner";
          spin.setAttribute("aria-label", "Running");
          right.appendChild(spin);
          if ((b.name === "subagent" || b.name === "bash") && b.toolCallId) {
            const stop = document.createElement("button");
            stop.type = "button";
            stop.className = "tool-stop-btn";
            stop.textContent = "Stop";
            stop.addEventListener("click", () => {
              sendUp({
                type: b.name === "subagent" ? "killSubagent" : "killBash",
                toolCallId: b.toolCallId,
              });
            });
            right.appendChild(stop);
          }
        } else {
          const status = document.createElement("span");
          status.textContent = isErr ? "failed" : "ok";
          right.appendChild(status);
        }
        row.appendChild(right);
        article.appendChild(row);
      } else if (b.kind === "error") {
        renderedAny = true;
        const box = document.createElement("div");
        box.className = "error-box";
        box.textContent = b.text || "Error";
        article.appendChild(box);
      }
    }

    if (!m._done && !renderedAny) {
      const working = document.createElement("div");
      working.className = "working-indicator";
      working.innerHTML = '<span class="working-dot"></span><span>Working...</span>';
      article.appendChild(working);
    }

    if (m._done && m._stopReason !== "aborted" && m._stopReason !== "error") {
      const hasOutput = blocks.some(
        (b) => b.kind === "tool" || b.kind === "error" || (b.kind === "text" && (b.text || "").trim()),
      );
      if (!hasOutput) {
        const hasThinking = blocks.some((b) => b.kind === "thinking" && (b.text || "").trim());
        const notice = document.createElement("div");
        notice.className = "empty-reply";
        notice.innerHTML = `<span>${
          hasThinking ? "Model returned no visible text (thinking only)." : "Model returned an empty response."
        }</span>`;
        if (m.id === lastAsstId && !state.busy && state.hostOnline) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "empty-reply-btn";
          btn.textContent = "Continue";
          btn.addEventListener("click", () => sendPrompt("Please provide your answer."));
          notice.appendChild(btn);
        }
        article.appendChild(notice);
      }
    }

    const usageStr = fmtTurnUsage(m.turnUsage);
    if (usageStr) {
      const meta = document.createElement("div");
      meta.className = "msg-meta";
      meta.textContent = usageStr;
      article.appendChild(meta);
    }

    frag.appendChild(article);
  }

  if (state.compacting) {
    const status = document.createElement("div");
    status.className = "working-indicator";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    status.innerHTML = '<span class="working-dot"></span><span>Compacting context...</span>';
    frag.appendChild(status);
  }

  // Keep empty-state element, replace message nodes cleanly.
  els.transcriptInner.innerHTML = "";
  els.transcriptInner.appendChild(els.emptyState);
  els.transcriptInner.appendChild(frag);

  if (state.follow) {
    els.transcript.scrollTop = els.transcript.scrollHeight;
  }
}

function findMsg(id) {
  return state.messages.find((m) => m.id === id);
}

function ensureBlock(msg, index, kind) {
  if (!msg.blocks) msg.blocks = [];
  let b = msg.blocks.find((x) => x.index === index && x.kind === kind);
  if (!b) {
    b = { index, kind, text: "" };
    msg.blocks.push(b);
  }
  return b;
}

function applyDownFrame(frame) {
  if (!frame || typeof frame !== "object") return;
  switch (frame.type) {
    case "state": {
      const wasCompacting = state.compacting;
      state.modelLabel = frame.modelLabel || "";
      state.modelKey = frame.modelKey || null;
      state.subagentKey = frame.subagentKey || null;
      state.models = Array.isArray(frame.models) ? frame.models : [];
      state.usage = frame.usage || null;
      state.busy = Boolean(frame.busy);
      state.compacting = Boolean(frame.compacting);
      setStatusUI();
      if (wasCompacting !== state.compacting) scheduleRender();
      if (state.sheet) renderSheet();
      break;
    }
    case "cleared":
      state.messages = [];
      state.permission = null;
      state.editsSummary = null;
      renderPermission();
      renderEdits();
      scheduleRender();
      break;
    case "history":
      state.messages = (frame.messages || []).map((m) => ({
        ...m,
        _done: true,
        blocks: (m.blocks || []).map((b) => ({ ...b })),
      }));
      scheduleRender();
      break;
    case "partial": {
      let msg = findMsg(frame.messageId);
      if (!msg) {
        msg = { id: frame.messageId, role: "assistant", blocks: [], _done: false };
        state.messages.push(msg);
      }
      msg.blocks = (frame.blocks || []).map((b) => ({ ...b }));
      scheduleRender();
      break;
    }
    case "userMessage":
      state.messages.push({ id: frame.id, role: "user", text: frame.text });
      scheduleRender();
      break;
    case "messageStart":
      if (!findMsg(frame.messageId)) {
        state.messages.push({ id: frame.messageId, role: "assistant", blocks: [], _done: false });
      }
      scheduleRender();
      break;
    case "text": {
      let msg = findMsg(frame.messageId);
      if (!msg) {
        msg = { id: frame.messageId, role: "assistant", blocks: [], _done: false };
        state.messages.push(msg);
      }
      const b = ensureBlock(msg, frame.index, "text");
      b.text = (b.text || "") + (frame.delta || "");
      scheduleRender();
      break;
    }
    case "thinking": {
      let msg = findMsg(frame.messageId);
      if (!msg) {
        msg = { id: frame.messageId, role: "assistant", blocks: [], _done: false };
        state.messages.push(msg);
      }
      const b = ensureBlock(msg, frame.index, "thinking");
      b.text = (b.text || "") + (frame.delta || "");
      b._open = true;
      scheduleRender();
      break;
    }
    case "toolStart": {
      let msg = findMsg(frame.messageId);
      if (!msg) {
        msg = { id: frame.messageId, role: "assistant", blocks: [], _done: false };
        state.messages.push(msg);
      }
      const existing = (msg.blocks || []).find((x) => x.toolCallId === frame.toolCallId);
      if (!existing) {
        msg.blocks.push({
          index: frame.index,
          kind: "tool",
          toolCallId: frame.toolCallId,
          name: frame.name,
          summary: frame.summary,
          status: "running",
        });
      }
      scheduleRender();
      break;
    }
    case "toolProgress":
      for (let i = state.messages.length - 1; i >= 0; i--) {
        const b = (state.messages[i].blocks || []).find((x) => x.toolCallId === frame.toolCallId);
        if (b) {
          b.progress = frame.action;
          scheduleRender();
          break;
        }
      }
      break;
    case "toolEnd":
      for (let i = state.messages.length - 1; i >= 0; i--) {
        const b = (state.messages[i].blocks || []).find((x) => x.toolCallId === frame.toolCallId);
        if (b) {
          b.status = frame.isError ? "error" : "done";
          b.isError = frame.isError;
          b.progress = undefined;
          scheduleRender();
          break;
        }
      }
      break;
    case "messageEnd": {
      const msg = findMsg(frame.messageId);
      if (msg) {
        msg._done = true;
        msg._stopReason = frame.stopReason;
        if (frame.turnUsage) msg.turnUsage = frame.turnUsage;
        const hasOutput = (msg.blocks || []).some(
          (b) => b.kind === "tool" || b.kind === "error" || (b.kind === "text" && (b.text || "").trim()),
        );
        for (const b of msg.blocks || []) {
          if (b.kind === "thinking") b._open = !hasOutput && frame.stopReason !== "aborted";
        }
      }
      state.busy = false;
      setStatusUI();
      scheduleRender();
      break;
    }
    case "error":
      state.messages.push({
        id: `err-${Date.now()}`,
        role: "assistant",
        blocks: [{ index: 0, kind: "error", text: frame.message }],
        _done: true,
      });
      scheduleRender();
      break;
    case "permission":
      state.permission = frame;
      renderPermission();
      break;
    case "permissionClose":
      if (state.permission?.requestId === frame.requestId) {
        state.permission = null;
        renderPermission();
      }
      break;
    case "editsSummary":
      state.editsSummary = frame;
      renderEdits();
      break;
  }
}

function sendUp(frame) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return;
  state.ws.send(JSON.stringify(frame));
}

function sendPrompt(text) {
  const trimmed = text.trim();
  if (!trimmed || !state.hostOnline) return;
  if (trimmed.startsWith("/")) {
    alert("Slash commands are disabled in remote mode.");
    return;
  }
  state.follow = true;
  sendUp({ type: "send", text: trimmed });
}

function connectWs() {
  if (state.ws) {
    try {
      state.ws.close();
    } catch {
      // ignore
    }
  }
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${location.host}/ws/client`);
  state.ws = ws;

  ws.addEventListener("open", () => {
    state.reconnectAttempt = 0;
    clearInterval(state.pingTimer);
    state.pingTimer = setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send("ping");
    }, 25000);
    sendUp({ type: "sync", lastSeq: state.lastSeq });
  });

  ws.addEventListener("message", (ev) => {
    if (ev.data === "pong") return;
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === "hostStatus") {
      const wasOnline = state.hostOnline;
      state.hostOnline = Boolean(msg.online);
      if (msg.workspaceName) state.workspaceName = msg.workspaceName;
      setStatusUI();
      if (state.hostOnline && !wasOnline) {
        sendUp({ type: "sync", lastSeq: state.lastSeq });
      }
      return;
    }
    if (msg.type === "event") {
      if (typeof msg.seq === "number") state.lastSeq = Math.max(state.lastSeq, msg.seq);
      applyDownFrame(msg.frame);
      return;
    }
    if (msg.type === "replay" && Array.isArray(msg.events)) {
      for (const e of msg.events) {
        if (typeof e.seq === "number") state.lastSeq = Math.max(state.lastSeq, e.seq);
        applyDownFrame(e.frame);
      }
      return;
    }
    if (msg.type === "snapshot" && Array.isArray(msg.frames)) {
      if (typeof msg.seq === "number") state.lastSeq = msg.seq;
      for (const f of msg.frames) applyDownFrame(f);
    }
  });

  ws.addEventListener("close", (ev) => {
    clearInterval(state.pingTimer);
    if (ev.code === 4002) {
      // Revoked by desktop
      state.authenticated = false;
      state.hostOnline = false;
      showAuth("This device was signed out from VS Code. Scan a new QR code to reconnect.");
      return;
    }
    state.hostOnline = false;
    setStatusUI();
    if (!state.authenticated) return;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(state.reconnectAttempt++, 5));
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = setTimeout(connectWs, delay);
  });
}

function showAuth(errorMsg) {
  els.authView.classList.remove("hidden");
  els.chatView.classList.add("hidden");
  els.logoutBtn.classList.add("hidden");
  if (errorMsg) {
    els.authError.textContent = errorMsg;
    els.authError.classList.remove("hidden");
  } else {
    els.authError.classList.add("hidden");
  }
  setStatusUI();
}

function showChat() {
  els.authView.classList.add("hidden");
  els.chatView.classList.remove("hidden");
  els.logoutBtn.classList.remove("hidden");
  setStatusUI();
  connectWs();
}

async function pairWith(payload) {
  const res = await fetch("/api/pair", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || `Sign in failed (${res.status})`);
  }
  state.authenticated = true;
  showChat();
}

async function boot() {
  // Auto-pair from QR fragment: /pair#<code> or /#<code>
  const hash = location.hash.replace(/^#/, "").trim();
  if (hash && (location.pathname === "/pair" || location.pathname === "/")) {
    history.replaceState(null, "", "/");
    try {
      await pairWith({ code: hash });
      return;
    } catch (err) {
      showAuth(err.message || "Pairing link expired. Refresh the QR code in VS Code.");
      return;
    }
  }

  try {
    const res = await fetch("/api/status");
    const data = await res.json();
    if (data.authenticated) {
      state.authenticated = true;
      state.hostOnline = Boolean(data.hostOnline);
      state.workspaceName = data.workspaceName || "";
      showChat();
      return;
    }
  } catch {
    // fall through to auth view
  }
  showAuth("");
}

// UI event wiring
els.authForm.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const raw = els.tokenInput.value.trim();
  if (!raw) return;
  const hashIdx = raw.indexOf("#");
  const code = (hashIdx >= 0 ? raw.slice(hashIdx + 1) : raw).trim();
  if (!code) return;
  els.authError.classList.add("hidden");
  try {
    await pairWith({ code });
    els.tokenInput.value = "";
  } catch (err) {
    els.authError.textContent = err.message;
    els.authError.classList.remove("hidden");
  }
});

els.logoutBtn.addEventListener("click", async () => {
  state.authenticated = false;
  state.hostOnline = false;
  if (state.ws) state.ws.close();
  await fetch("/api/logout", { method: "POST" }).catch(() => {});
  showAuth("");
});

els.composer.addEventListener("submit", (ev) => {
  ev.preventDefault();
  if (state.busy || state.compacting || !state.hostOnline) return;
  const text = els.promptInput.value;
  if (!text.trim()) return;
  sendPrompt(text);
  els.promptInput.value = "";
  if (!state.manualHeight) {
    els.promptInput.style.height = "auto";
  }
});

els.promptInput.addEventListener("input", () => {
  if (state.manualHeight) return;
  els.promptInput.style.height = "auto";
  els.promptInput.style.height = `${Math.min(150, els.promptInput.scrollHeight)}px`;
});

// Drag the top grip to resize the composer taller/shorter; double-click resets.
els.composerGrip.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  state.manualHeight = true;
  const keepBottom = state.follow;
  els.composerGrip.classList.add("dragging");
  els.composerGrip.setPointerCapture(ev.pointerId);
  els.promptInput.style.maxHeight = "none";
  const startY = ev.clientY;
  const startH = els.promptInput.offsetHeight;
  const onMove = (e) => {
    const h = Math.max(44, Math.min(360, startH + (startY - e.clientY)));
    els.promptInput.style.height = `${h}px`;
    if (keepBottom) {
      els.transcript.scrollTop = els.transcript.scrollHeight;
      state.follow = true;
    }
  };
  const onUp = () => {
    els.composerGrip.classList.remove("dragging");
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
});

els.composerGrip.addEventListener("dblclick", () => {
  const keepBottom = state.follow;
  state.manualHeight = false;
  els.promptInput.style.maxHeight = "";
  els.promptInput.style.height = "auto";
  els.promptInput.style.height = `${Math.min(150, els.promptInput.scrollHeight)}px`;
  if (keepBottom) {
    els.transcript.scrollTop = els.transcript.scrollHeight;
    state.follow = true;
  }
});

els.promptInput.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
    ev.preventDefault();
    els.composer.requestSubmit();
  }
});

els.stopBtn.addEventListener("click", () => {
  sendUp({ type: "cancel" });
});

// Model and context sheets.
function closeSheets() {
  state.sheet = null;
  els.modelSheet.classList.add("hidden");
  els.ctxSheet.classList.add("hidden");
}

function openSheet(name) {
  if (state.sheet === name) {
    closeSheets();
    return;
  }
  // The button shows the chat model, so always open on the chat tab.
  if (name === "model") state.modelTab = "chat";
  state.sheet = name;
  els.modelSheet.classList.toggle("hidden", name !== "model");
  els.ctxSheet.classList.toggle("hidden", name !== "ctx");
  renderSheet();
}

function renderSheet() {
  if (state.sheet === "model") renderModelList();
  if (state.sheet === "ctx") renderCtxSheet();
}

function renderModelList() {
  for (const tab of els.sheetTabs) {
    tab.classList.toggle("active", tab.dataset.tab === state.modelTab);
  }
  const rows = [];
  if (state.modelTab === "subagent") {
    rows.push({
      key: null,
      label: "Same as chat",
      meta: "",
      selected: !state.subagentKey,
    });
  }
  for (const m of state.models) {
    rows.push({
      key: m.key,
      label: m.label,
      meta: m.provider,
      selected:
        state.modelTab === "chat" ? m.key === state.modelKey : m.key === state.subagentKey,
    });
  }
  els.modelList.innerHTML = rows
    .map(
      (row) => `<button type="button" class="sheet-item${row.selected ? " selected" : ""}" data-key="${esc(
        row.key ?? "",
      )}">
        <span>${esc(row.label)}</span>
        ${row.meta ? `<span class="sheet-item-meta">${esc(row.meta)}</span>` : ""}
      </button>`,
    )
    .join("");
}

function renderCtxButton() {
  const u = state.usage;
  if (!u || !u.contextWindow) {
    els.ctxBtn.classList.add("hidden");
    return;
  }
  els.ctxBtn.classList.remove("hidden");
  const ratio = Math.max(0, Math.min(1, u.tokens / u.contextWindow));
  const pct = Math.round(ratio * 100);
  const circumference = 2 * Math.PI * 6.6;
  els.ctxArc.style.strokeDasharray = circumference.toFixed(2);
  els.ctxArc.style.strokeDashoffset = (circumference * (1 - ratio)).toFixed(2);
  els.ctxArc.classList.toggle("warn", pct >= 75 && pct < 90);
  els.ctxArc.classList.toggle("high", pct >= 90);
  els.ctxLabel.textContent = `${pct}%`;
}

function renderCtxSheet() {
  const u = state.usage;
  if (!u || !u.contextWindow) {
    els.ctxSummary.textContent = "Context size unknown yet.";
  } else {
    const pct = Math.max(0, Math.min(100, Math.round((u.tokens / u.contextWindow) * 100)));
    els.ctxSummary.textContent = `${pct}%${u.approximate ? " approximate" : ""} · ${fmtTokens(
      u.tokens,
    )} / ${fmtTokens(u.contextWindow)}`;
  }
  els.compactBtn.disabled = state.compacting || state.busy;
  els.compactBtn.textContent = state.compacting ? "Compacting..." : "Compact context";
}

els.modelBtn.addEventListener("click", () => openSheet("model"));
els.ctxBtn.addEventListener("click", () => openSheet("ctx"));

for (const tab of els.sheetTabs) {
  tab.addEventListener("click", () => {
    state.modelTab = tab.dataset.tab === "subagent" ? "subagent" : "chat";
    renderModelList();
  });
}

els.modelList.addEventListener("click", (ev) => {
  const btn = ev.target.closest(".sheet-item");
  if (!btn) return;
  const key = btn.dataset.key || null;
  if (state.modelTab === "chat") {
    if (key) sendUp({ type: "setModel", key });
  } else {
    sendUp({ type: "setSubagentModel", key });
  }
  closeSheets();
});

els.compactBtn.addEventListener("click", () => {
  sendUp({ type: "compact" });
  closeSheets();
});

document.addEventListener("click", (ev) => {
  if (!state.sheet) return;
  if (ev.target.closest(".sheet") || ev.target.closest(".meta-btn")) return;
  closeSheets();
});

document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") closeSheets();
});

els.transcript.addEventListener("scroll", () => {
  const t = els.transcript;
  state.follow = t.scrollHeight - t.scrollTop - t.clientHeight < 60;
});

if (typeof ResizeObserver === "function") {
  new ResizeObserver(() => {
    if (state.follow) {
      els.transcript.scrollTop = els.transcript.scrollHeight;
    }
  }).observe(els.transcript);
}

boot();
