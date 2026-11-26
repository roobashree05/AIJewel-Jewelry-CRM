/* ============================================================
   AIJewel CRM — App Shell / Router / View Renderers
   ============================================================ */

Store.load();
// Backend.init() runs after Auth.bootstrap in startApp() so AUTH_REQUIRED cannot
// silently fall through to mock CRM screens for Meta App Review.

const NAV = [
  {id:"dashboard", label:"Dashboard", ic:"◆"},
  {id:"leads", label:"Leads", ic:"☰"},
  {id:"customers", label:"Customers", ic:"◈"},
  {id:"whatsapp", label:"WhatsApp", ic:"◉"},
  {id:"campaigns", label:"Campaigns", ic:"▲"},
  {id:"calendar", label:"Calendar", ic:"▦"},
  {id:"calls", label:"Calls", ic:"☎"},
  {id:"knowledge", label:"Knowledge Base", ic:"◐"},
  {id:"voicebot", label:"Voice Bot", ic:"◎"},
  {id:"reports", label:"Reports", ic:"▤"},
  {id:"notifications", label:"Notifications", ic:"◒"},
  {id:"users", label:"Users", ic:"◇"},
  {id:"audit", label:"Audit Logs", ic:"▥"},
];

let state = { view:"dashboard", leadPage:1, leadPageSize:8, leadSearch:"", leadFilter:"", activeConvo:null, leadDetailId:null };

function el(html){ const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }
function $(sel, root=document){ return root.querySelector(sel); }
function $all(sel, root=document){ return [...root.querySelectorAll(sel)]; }
function esc(v){ return String(v==null?"":v).replace(/[&<>"']/g, ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch])); }

function toast(msg){
  const wrap = $("#toastWrap");
  const t = el(`<div class="toast">${msg}</div>`);
  wrap.appendChild(t);
  setTimeout(()=>t.remove(), 3200);
}

function statusBadgeClass(s){
  return {
    NEW:"b-new", CONTACTED:"b-scheduled", QUALIFIED:"b-qualified", MEETING_SCHEDULED:"b-scheduled",
    FOLLOW_UP:"b-followup", CONVERTED:"b-converted", LOST:"b-lost",
    ACTIVE:"b-active", DRAFT:"b-draft", SCHEDULED:"b-scheduled", COMPLETED:"b-completed",
    Completed:"b-completed", Missed:"b-missed", Open:"b-scheduled",
  }[s] || "b-draft";
}

/* ---------------- Shell ---------------- */
function renderShell(){
  const sidebar = $("#sidebarNav");
  sidebar.innerHTML = NAV.map(n => `
    <a class="nav-item" data-view="${n.id}"><span class="ic">${n.ic}</span><span class="label">${n.label}</span></a>
  `).join("") + `<div class="nav-sep"></div><a class="nav-item" data-view="settings"><span class="ic">⚙</span><span class="label">Settings</span></a>`;

  $all(".nav-item", sidebar).forEach(item=>{
    item.addEventListener("click", ()=> navigate(item.dataset.view));
  });
}

function navigate(view, opts={}){
  if (window.Auth && Auth.needsLogin && Auth.needsLogin()) {
    showAuthGate();
    return;
  }
  state.view = view;
  Object.assign(state, opts);
  $all(".nav-item").forEach(n => n.classList.toggle("active", n.dataset.view === view));
  render();
}

function initialsOf(user){
  const n = String((user && (user.name || user.email)) || "AJ").trim();
  const parts = n.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return n.slice(0, 2).toUpperCase();
}

function updateUserChrome(){
  const user = window.Auth && Auth.user;
  const avatar = $("#userAvatar");
  const pill = $("#authUserPill");
  const logout = $("#btnLogout");
  if (avatar) avatar.textContent = initialsOf(user);
  if (pill) {
    if (user) {
      pill.hidden = false;
      pill.textContent = (user.name || user.email) + (user.role ? " · " + user.role : "");
    } else {
      pill.hidden = true;
      pill.textContent = "";
    }
  }
  if (logout) logout.hidden = !(window.Auth && (Auth.isAuthenticated() || Auth.authRequired));
}

function setAuthBusy(btn, busy){
  if (!btn) return;
  btn.disabled = !!busy;
  const label = btn.querySelector(".auth-btn-label");
  const loading = btn.querySelector(".auth-btn-loading");
  if (label) label.hidden = !!busy;
  if (loading) loading.hidden = !busy;
}

function clearAuthErrors(){
  const le = $("#authLoginError"); if (le) { le.hidden = true; le.textContent = ""; }
  const re = $("#authRegisterError"); if (re) { re.hidden = true; re.textContent = ""; }
}

function passwordStrengthIssue(pw){
  if (!pw || pw.length < 10) return "Password must be at least 10 characters.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "Password must contain letters and numbers.";
  return null;
}

function updateRegisterPasswordHints(){
  const pw = ($("#authRegPassword") && $("#authRegPassword").value) || "";
  const pw2 = ($("#authRegPassword2") && $("#authRegPassword2").value) || "";
  const map = {
    length: pw.length >= 10,
    letter: /[A-Za-z]/.test(pw),
    digit: /\d/.test(pw),
    match: pw.length > 0 && pw === pw2,
  };
  $all("#authPasswordReqs [data-req]").forEach((li) => {
    const ok = map[li.dataset.req];
    li.classList.toggle("ok", !!ok);
    li.classList.toggle("bad", pw.length > 0 && !ok);
  });
}

function setAuthMode(mode){
  const loginPanel = $("#authLoginPanel");
  const registerPanel = $("#authRegisterPanel");
  const isRegister = mode === "register";
  if (loginPanel) {
    loginPanel.hidden = isRegister;
    loginPanel.setAttribute("aria-hidden", isRegister ? "true" : "false");
  }
  if (registerPanel) {
    registerPanel.hidden = !isRegister;
    registerPanel.setAttribute("aria-hidden", isRegister ? "false" : "true");
  }
  clearAuthErrors();
  syncRegisterAvailability();
  if (isRegister) updateRegisterPasswordHints();
  const focusId = isRegister ? "authRegName" : "authEmail";
  const focusEl = document.getElementById(focusId);
  if (focusEl && !focusEl.disabled) setTimeout(() => focusEl.focus(), 40);
}

function syncRegisterAvailability(){
  const open = !!(window.Auth && Auth.registrationOpen);
  const closed = $("#authRegisterClosed");
  const form = $("#authRegisterForm");
  const btn = $("#authRegisterBtn");
  if (closed) closed.hidden = open;
  if (form) {
    $all("input", form).forEach((input) => { input.disabled = !open; });
  }
  if (btn) btn.disabled = !open;
}

function showAuthGate(){
  const gate = $("#authGate");
  const shell = $("#appShell");
  if (gate) gate.hidden = false;
  if (shell) shell.hidden = true;
  setAuthMode("login");
  const hint = $("#authHint");
  if (hint) {
    if (!Auth.backendReachable) {
      hint.textContent = "Backend is unreachable. Start the WhatsApp integration server, then reload.";
    } else if (Auth.authRequired) {
      hint.textContent = "Use the account credentials provided by your administrator.";
    } else {
      hint.textContent = "Local demo mode: sign in when AUTH_REQUIRED is enabled on the backend.";
    }
  }
}

function showAppShell(){
  const gate = $("#authGate");
  const shell = $("#appShell");
  if (gate) gate.hidden = true;
  if (shell) shell.hidden = false;
  updateUserChrome();
}

function bindAuthForms(){
  $all("[data-auth-mode]").forEach((btn) => {
    btn.addEventListener("click", () => setAuthMode(btn.dataset.authMode));
  });

  $all("[data-auth-eye]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = document.getElementById(btn.dataset.authEye);
      if (!input) return;
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "Hide" : "Show";
      btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
    });
  });

  const regPw = $("#authRegPassword");
  const regPw2 = $("#authRegPassword2");
  if (regPw) regPw.addEventListener("input", updateRegisterPasswordHints);
  if (regPw2) regPw2.addEventListener("input", updateRegisterPasswordHints);

  const loginForm = $("#authLoginForm");
  if (loginForm) loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#authLoginError");
    const btn = $("#authLoginBtn");
    clearAuthErrors();
    const email = String(($("#authEmail") && $("#authEmail").value) || "").trim();
    const password = String(($("#authPassword") && $("#authPassword").value) || "");
    if (!email || !password) {
      if (err) { err.hidden = false; err.textContent = "Enter your email and password."; }
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      if (err) { err.hidden = false; err.textContent = "Enter a valid email address."; }
      return;
    }
    setAuthBusy(btn, true);
    const result = await Auth.login(email, password);
    setAuthBusy(btn, false);
    if (!result.ok) {
      if (err) { err.hidden = false; err.textContent = result.error || "Sign-in failed."; }
      return;
    }
    await enterAuthenticatedApp();
  });

  const regForm = $("#authRegisterForm");
  if (regForm) regForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#authRegisterError");
    const btn = $("#authRegisterBtn");
    clearAuthErrors();
    if (!(window.Auth && Auth.registrationOpen)) {
      if (err) { err.hidden = false; err.textContent = "Self-registration is disabled."; }
      return;
    }
    const name = String(($("#authRegName") && $("#authRegName").value) || "").trim();
    const email = String(($("#authRegEmail") && $("#authRegEmail").value) || "").trim();
    const password = String(($("#authRegPassword") && $("#authRegPassword").value) || "");
    const password2 = String(($("#authRegPassword2") && $("#authRegPassword2").value) || "");
    if (!name) {
      if (err) { err.hidden = false; err.textContent = "Full name is required."; }
      return;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      if (err) { err.hidden = false; err.textContent = "Enter a valid email address."; }
      return;
    }
    const pwIssue = passwordStrengthIssue(password);
    if (pwIssue) {
      if (err) { err.hidden = false; err.textContent = pwIssue; }
      updateRegisterPasswordHints();
      return;
    }
    if (password !== password2) {
      if (err) { err.hidden = false; err.textContent = "Passwords do not match."; }
      updateRegisterPasswordHints();
      return;
    }
    setAuthBusy(btn, true);
    const result = await Auth.register(name, email, password);
    setAuthBusy(btn, false);
    if (!result.ok) {
      if (err) { err.hidden = false; err.textContent = result.error || "Registration failed."; }
      return;
    }
    await enterAuthenticatedApp();
  });

  const logout = $("#btnLogout");
  if (logout) logout.addEventListener("click", async () => {
    await Auth.logout();
    if (typeof Backend !== "undefined") {
      Backend.online = false;
      if (Backend._socket) { try { Backend._socket.disconnect(); } catch (e) {} Backend._socket = null; }
    }
    showAuthGate();
    toast("Signed out");
  });
}

async function enterAuthenticatedApp(){
  showAppShell();
  renderShell();
  if (typeof Backend !== "undefined") await Backend.init();
  navigate("dashboard");
  toast("Signed in as " + (Auth.user && (Auth.user.name || Auth.user.email)));
}

window.onAuthSessionExpired = async function onAuthSessionExpired(){
  if (!window.Auth || !Auth.authRequired) return;
  await Auth.logout();
  showAuthGate();
};

function render(){
  const content = $("#content");
  $("#topbarTitle").textContent = NAV.find(n=>n.id===state.view)?.label || (state.view === "leadDetail" ? "Lead 360 View" : "Settings");
  const renderer = RENDERERS[state.view] || RENDERERS.dashboard;
  // Build the new view BEFORE clearing the old one, so a view (e.g. the WhatsApp chat) can read the
  // old DOM to keep typing focus, caret and scroll position across live updates.
  const view = renderer();
  content.innerHTML = "";
  content.appendChild(view);
}

/* ---------------- Dashboard ---------------- */
function renderDashboard(){
  const d = Store.data;
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const stats = backendConnected ? Backend.getStats() : null;
  const leads = backendConnected ? Backend.getLeads() : d.leads;
  const total = backendConnected && stats ? stats.totalLeads : leads.length;
  const counts = {};
  leads.forEach(l => counts[l.status] = (counts[l.status]||0)+1);
  const meetingsCount = backendConnected && stats ? stats.meetings : d.meetings.length;
  const activity = backendConnected ? Backend.getAudit() : d.audit;
  const wrap = el(`<div class="view active"></div>`);
  wrap.innerHTML = `
    <div class="page-head">
      <div><h2>Good Morning, Admin</h2><div class="page-sub">${backendConnected ? "Live data from the real backend/database" : "Here's what's happening at AIJewel today"}</div></div>
      <button class="btn" id="btnRefresh">↻ Refresh</button>
    </div>
    <div class="grid grid-4" style="margin-bottom:14px;">
      ${kpi("Total Leads", total, backendConnected ? "" : "+2.4%", true)}
      ${kpi("New Leads", counts.NEW||0, backendConnected ? "" : "+8.6%", true)}
      ${kpi("Qualified Leads", counts.QUALIFIED||0, backendConnected ? "" : "+15.2%", true)}
      ${kpi("Meetings", meetingsCount, backendConnected ? "" : "+6.1%", true)}
    </div>
    <div class="grid grid-3">
      <div class="card">
        <div class="card-title">Lead Status <small>${total} total</small></div>
        <div style="display:flex;gap:18px;align-items:center;">
          <div class="donut"></div>
          <div class="legend">
            ${Object.keys(counts).length ? Object.entries(counts).map(([k,v],i)=>`<div class="legend-item"><span class="legend-dot" style="background:${["var(--emerald)","var(--gold)","var(--blue)","var(--rose)","#3a4666","#8B93A9","#5B8DEF"][i%7]}"></span>${k.replace("_"," ")} — ${v}</div>`).join("") : `<div class="muted" style="font-size:12.5px;">No leads yet.</div>`}
          </div>
        </div>
      </div>
      <div class="card">
        <div class="card-title">Campaign Performance ${backendConnected ? '<small style="font-weight:400;">(no Campaigns backend yet — mock)</small>' : ''}</div>
        <div class="bars">
          ${d.campaigns.map(c=>`<div class="bar-wrap"><div class="bar" style="height:${Math.max(6,(c.responses/8))}px"></div><div class="bar-label">${c.name.split(" ")[0]}</div></div>`).join("")}
        </div>
      </div>
      <div class="card">
        <div class="card-title">Recent Activity</div>
        <div class="timeline">
          ${activity.length ? activity.slice(0,5).map(a=>{
            const user = a.user || a.actor, entity = a.entity || a.entity_type, entityId = a.entityId || a.entity_id, time = a.time || a.created_at;
            return `<div class="tl-item"><div class="tl-dot"></div><div class="tl-content"><b>${user}</b> ${a.action.toLowerCase()} <span class="muted">${entityId||''}</span><div class="tl-time">${timeAgo(time)}</div></div></div>`;
          }).join("") : `<div class="muted" style="font-size:12.5px;">No activity yet.</div>`}
        </div>
      </div>
    </div>
  `;
  wrap.querySelector("#btnRefresh").addEventListener("click", async ()=>{
    if(backendConnected){ await Promise.all([Backend.refreshLeads(), Backend.refreshStats(), Backend.refreshAudit()]); }
    toast("Dashboard refreshed"); render();
  });
  return wrap;
}
function kpi(label, value, delta, up){
  return `<div class="card kpi"><div class="kpi-label">${label}</div><div class="kpi-value">${value.toLocaleString()}</div><span class="kpi-delta ${up?'up':'down'}">${delta}</span></div>`;
}

/* ---------------- Leads ---------------- */
function renderLeads(){
  const wrap = el(`<div class="view active"></div>`);
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const d = Store.data;
  const allLeads = backendConnected ? Backend.getLeads() : d.leads;
  let filtered = allLeads.filter(l =>
    (!state.leadSearch || (l.name+l.shop+l.phone+l.email).toLowerCase().includes(state.leadSearch.toLowerCase())) &&
    (!state.leadFilter || l.status === state.leadFilter)
  );
  const pageSize = state.leadPageSize;
  const pages = Math.max(1, Math.ceil(filtered.length/pageSize));
  state.leadPage = Math.min(state.leadPage, pages);
  const pageItems = filtered.slice((state.leadPage-1)*pageSize, state.leadPage*pageSize);

  wrap.innerHTML = `
    <div class="page-head">
      <div><h2>Leads</h2><div class="page-sub">${backendConnected ? `${allLeads.length.toLocaleString()} total leads — live from database` : `${allLeads.length.toLocaleString()} total leads — no application-level limit`}</div></div>
      <div class="btn-row">
        <button class="btn" id="btnImport">⇩ Import CSV</button>
        <button class="btn" id="btnExport">⇧ Export</button>
        <button class="btn btn-gold" id="btnAddLead">+ Add Lead</button>
      </div>
    </div>
    <div class="toolbar">
      <div class="search">🔍 <input id="leadSearchInput" placeholder="Search name, shop, phone, email…" value="${state.leadSearch}"></div>
      <select class="filter" id="leadStatusFilter">
        <option value="">All Statuses</option>
        ${STATUSES.map(s=>`<option value="${s}" ${state.leadFilter===s?'selected':''}>${s.replace("_"," ")}</option>`).join("")}
      </select>
      <span class="muted" style="font-size:12px;">Showing ${pageItems.length ? (state.leadPage-1)*pageSize+1 : 0}-${Math.min(state.leadPage*pageSize, filtered.length)} of ${filtered.length}</span>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr><th>Name</th><th>Shop</th><th>Phone</th><th>Location</th><th>Source</th><th>Status</th><th>Assigned</th><th>Last Contact</th></tr></thead>
        <tbody id="leadsTbody">
        ${pageItems.length ? pageItems.map(l=>`
          <tr data-id="${l.id}">
            <td><b>${l.name}</b></td>
            <td>${l.shop}</td>
            <td>${l.phone}</td>
            <td>${l.location}</td>
            <td class="muted">${l.source.replace("_"," ")}</td>
            <td><span class="badge ${statusBadgeClass(l.status)}">${l.status.replace("_"," ")}</span></td>
            <td>${l.assignedTo}</td>
            <td class="muted">${timeAgo(l.lastContact)}</td>
          </tr>`).join("") : `<tr><td colspan="8"><div class="empty"><b>No leads ${backendConnected ? 'yet' : 'match your filters'}</b>${backendConnected ? 'Add a lead or import a CSV to get started.' : 'Try clearing the search or status filter.'}</div></td></tr>`}
        </tbody>
      </table>
    </div>
    <div class="pagination">
      <span>Page ${state.leadPage} of ${pages}</span>
      <div class="pg-btns" id="pgBtns"></div>
    </div>
  `;

  $("#btnAddLead", wrap).addEventListener("click", ()=> openAddLeadModal(backendConnected));
  $("#btnImport", wrap).addEventListener("click", ()=> backendConnected ? realImportCSV() : simulateImport());
  $("#btnExport", wrap).addEventListener("click", ()=>{
    if(backendConnected){
      const a = document.createElement("a");
      a.href = Backend.exportLeadsUrl(state.leadSearch, state.leadFilter);
      a.download = "";
      document.body.appendChild(a); a.click(); a.remove();
      toast(`Exporting ${filtered.length} leads from the real database…`);
    } else {
      downloadCsv("aijewel-leads.csv", ["name","shop","phone","email","location","source","status","assignedTo","notes"], filtered.map(l=>[l.name,l.shop,l.phone,l.email,l.location,l.source,l.status,l.assignedTo,l.notes]));
      toast(`Exported ${filtered.length} leads to CSV`);
    }
  });
  $("#leadSearchInput", wrap).addEventListener("input", (e)=>{ state.leadSearch = e.target.value; state.leadPage=1; render(); });
  $("#leadStatusFilter", wrap).addEventListener("change", (e)=>{ state.leadFilter = e.target.value; state.leadPage=1; render(); });
  $all("#leadsTbody tr[data-id]", wrap).forEach(row=>{
    row.addEventListener("click", ()=> navigate("leadDetail", {leadDetailId: row.dataset.id}));
  });

  const pgBtns = $("#pgBtns", wrap);
  const maxBtns = 5;
  let start = Math.max(1, state.leadPage - 2);
  let end = Math.min(pages, start + maxBtns - 1);
  start = Math.max(1, end - maxBtns + 1);
  pgBtns.innerHTML = `<span class="pg-btn" id="pgPrev">‹</span>` +
    Array.from({length:end-start+1}, (_,i)=>start+i).map(p=>`<span class="pg-btn ${p===state.leadPage?'active':''}" data-p="${p}">${p}</span>`).join("") +
    `<span class="pg-btn" id="pgNext">›</span>`;
  $all(".pg-btn[data-p]", pgBtns).forEach(b=> b.addEventListener("click", ()=>{ state.leadPage = +b.dataset.p; render(); }));
  $("#pgPrev", pgBtns).addEventListener("click", ()=>{ if(state.leadPage>1){state.leadPage--; render();} });
  $("#pgNext", pgBtns).addEventListener("click", ()=>{ if(state.leadPage<pages){state.leadPage++; render();} });

  return wrap;
}

function openAddLeadModal(backendConnected, asCustomer=false){
  const bg = $("#modalBg");
  bg.innerHTML = `
    <div class="modal">
      <div class="modal-head"><h3>${asCustomer ? "Add Customer" : "Add Lead"}</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <div class="field-row">
          <div class="field"><label>Name</label><input id="fName" placeholder="Kumar"></div>
          <div class="field"><label>Phone</label><input id="fPhone" placeholder="+91 98410 12345"></div>
        </div>
        <div class="field-row">
          <div class="field"><label>Shop Name</label><input id="fShop" placeholder="Kumar Jewellery"></div>
          <div class="field"><label>Location</label><input id="fLoc" placeholder="Coimbatore"></div>
        </div>
        <div class="field-row">
          <div class="field"><label>Source</label>
            <select id="fSource">${SOURCES.map(s=>`<option value="${s}">${s.replace("_"," ")}</option>`).join("")}</select>
          </div>
          <div class="field"><label>Status</label>
            <select id="fStatus">${STATUSES.map(s=>`<option value="${s}">${s.replace("_"," ")}</option>`).join("")}</select>
          </div>
        </div>
        <div class="field"><label>Notes</label><textarea id="fNotes" rows="2" placeholder="Optional notes"></textarea></div>
      </div>
      <div class="modal-foot">
        <button class="btn" id="modalCancel">Cancel</button>
        <button class="btn btn-gold" id="modalSave">${asCustomer ? "Save Customer" : "Save Lead"}</button>
      </div>
    </div>
  `;
  bg.classList.add("open");
  const close = ()=> bg.classList.remove("open");
  $("#modalClose").addEventListener("click", close);
  $("#modalCancel").addEventListener("click", close);
  $("#modalSave").addEventListener("click", async ()=>{
    const name = $("#fName").value.trim();
    const phone = $("#fPhone").value.trim();
    if(!name || !phone){ toast("Name and phone are required"); return; }

    if(backendConnected){
      const res = await Backend.createLead({
        name, phone,
        shop: $("#fShop").value.trim(),
        location: $("#fLoc").value.trim(),
        source: $("#fSource").value,
        status: asCustomer ? "CONVERTED" : $("#fStatus").value,
        notes: $("#fNotes").value.trim(),
      });
      if(!res.ok){ toast(res.status === 409 ? "⚠ " + res.error : "Backend: " + (res.error || "Could not create lead")); return; }
      close();
      state.leadPage = 1;
      toast(`Lead "${name}" saved to the database`);
      render();
      return;
    }

    const dup = Store.data.leads.find(l => l.phone.replace(/\s/g,"") === phone.replace(/\s/g,""));
    if(dup){ toast(`⚠ Duplicate detected — ${dup.name} already exists with this phone`); return; }
    const lead = {
      id: "LD-" + (2000 + Store.data.leads.length),
      name, phone,
      shop: $("#fShop").value.trim() || "-",
      email: "",
      location: $("#fLoc").value.trim() || "-",
      source: $("#fSource").value,
      status: asCustomer ? "CONVERTED" : $("#fStatus").value,
      assignedTo: EMPLOYEES[Store.data.leads.length % EMPLOYEES.length],
      tags: [], notes: $("#fNotes").value.trim(),
      lastContact: new Date().toISOString(), nextFollowUp: null,
      createdAt: new Date().toISOString(),
    };
    Store.data.leads.unshift(lead);
    Store.save();
    Store.logAction("Admin", "Create Lead", "Lead", lead.id);
    Store.notify("New Lead", `${lead.name} (${lead.shop}) added`, "👤", "lead");
    close();
    state.leadPage = 1;
    toast(`Lead "${name}" created successfully`);
    render();
  });
}

// Real CSV import: opens a native file picker, reads the actual file the
// user selects, and posts its raw text to the backend, which parses and
// persists it for real (see leads.routes.ts). No simulated numbers.
function realImportCSV(){
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".csv,text/csv";
  input.addEventListener("change", async ()=>{
    const file = input.files[0];
    if(!file) return;
    const text = await file.text();
    toast("Importing " + file.name + "…");
    const res = await Backend.importLeadsCSV(text);
    if(!res.ok){ toast("Backend: " + (res.error || "Import failed")); return; }
    const { added, duplicates, invalid } = res.data;
    toast(`Import complete — ${added} added, ${duplicates} duplicates skipped, ${invalid} invalid`);
    render();
  });
  input.click();
}

function simulateImport(){
  const input = document.createElement("input");
  input.type = "file"; input.accept = ".csv,text/csv";
  input.addEventListener("change", async ()=>{
    const file = input.files && input.files[0]; if(!file) return;
    try {
      const text = await file.text();
      const rows = parseCsvText(text);
      if(rows.length < 2) { toast("CSV is empty or has no data rows"); return; }
      const headers = rows[0].map(h=>h.trim().toLowerCase());
      const idx = (...names)=>names.map(n=>headers.indexOf(n)).find(i=>i>=0) ?? -1;
      const ni=idx("name","full name"), pi=idx("phone","phone number","mobile");
      if(ni<0 || pi<0){ toast("CSV must contain Name and Phone columns"); return; }
      let added=0, duplicates=0, invalid=0;
      for(const r of rows.slice(1)){
        const name=(r[ni]||"").trim(), phone=(r[pi]||"").trim();
        if(!name || !phone){ invalid++; continue; }
        if(Store.data.leads.some(l=>String(l.phone).replace(/\D/g,"")===phone.replace(/\D/g,""))){ duplicates++; continue; }
        Store.data.leads.unshift({id:"LD-IMP-"+Date.now()+"-"+added,name,phone,email:(r[idx("email")]||""),shop:(r[idx("shop","company","business")]||"-"),location:(r[idx("location","city")]||"-"),source:(r[idx("source")]||"CSV_IMPORT"),status:(r[idx("status")]||"NEW"),assignedTo:(r[idx("assignedto","assigned_to","assigned user")]||EMPLOYEES[added%EMPLOYEES.length]),tags:[],notes:(r[idx("notes")]||"Imported from CSV"),lastContact:new Date().toISOString(),nextFollowUp:null,createdAt:new Date().toISOString()}); added++;
      }
      Store.save(); Store.logAction("Admin","Import Leads","Lead",`bulk-${added}`);
      toast(`Import complete — ${added} added, ${duplicates} duplicates skipped, ${invalid} invalid`); render();
    } catch(e){ toast("Could not read CSV file: "+(e.message||"unknown error")); }
  });
  input.click();
}
function parseCsvText(text){
  const rows=[]; let row=[], cell="", quoted=false;
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(c==='"' && quoted && text[i+1]==='"'){cell+='"';i++;}
    else if(c==='"'){quoted=!quoted;}
    else if(c===',' && !quoted){row.push(cell);cell="";}
    else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(v=>v.trim()))rows.push(row);row=[];cell="";}
    else cell+=c;
  }
  row.push(cell); if(row.some(v=>v.trim()))rows.push(row); return rows;
}
function downloadCsv(filename, headers, rows){
  const quote=v=>'"'+String(v??"").replace(/"/g,'""')+'"';
  const csv=[headers,...rows].map(r=>r.map(quote).join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob(["\uFEFF",csv],{type:"text/csv;charset=utf-8;"}));
  const a=document.createElement("a"); a.href=url; a.download=filename; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
}

/* ---------------- Lead Detail (360 view) ---------------- */
function renderLeadDetail(){
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const leadsList = backendConnected ? Backend.getLeads() : Store.data.leads;
  const lead = leadsList.find(l => l.id === state.leadDetailId);
  const wrap = el(`<div class="view active"></div>`);
  if(!lead){ wrap.innerHTML = `<div class="empty"><b>Lead not found</b></div>`; return wrap; }
  const calls = Store.data.calls.filter(c => c.leadId === lead.id);
  const meetings = Store.data.meetings.filter(m => m.leadId === lead.id);
  wrap.innerHTML = `
    <a class="back-link" id="backToLeads">← Back to Leads</a>
    <div class="detail-head">
      <div class="detail-avatar">${lead.name[0]}</div>
      <div style="flex:1;">
        <h2>${lead.name} <span class="badge ${statusBadgeClass(lead.status)}">${lead.status.replace("_"," ")}</span></h2>
        <div class="page-sub">${lead.shop} · ${lead.location} · ${lead.phone}</div>
      </div>
      <div class="btn-row">
        <button class="btn" id="dCall">☎ Call</button>
        <button class="btn" id="dWa">◉ WhatsApp</button>
        <button class="btn" id="dMtg">📅 Schedule Meeting</button>
        <button class="btn btn-gold" id="dFollow">+ Follow-up</button>
      </div>
    </div>
    <div class="grid grid-3">
      <div class="card">
        <div class="card-title">Lead Information</div>
        <div class="kv">
          <span class="k">Email</span><span>${lead.email||'-'}</span>
          <span class="k">Source</span><span>${lead.source.replace("_"," ")}</span>
          <span class="k">Assigned</span><span>${lead.assignedTo}</span>
          <span class="k">Created</span><span>${fmtDate(lead.createdAt)}</span>
          <span class="k">Last Contact</span><span>${fmtDate(lead.lastContact)}</span>
          <span class="k">Next Follow-up</span><span>${lead.nextFollowUp?fmtDate(lead.nextFollowUp):'-'}</span>
          <span class="k">Tags</span><span>${lead.tags.length?lead.tags.join(", "):'-'}</span>
        </div>
      </div>
      <div class="card">
        <div class="card-title">Calls <small>${calls.length}</small></div>
        ${calls.length ? calls.map(c=>`<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12.5px;"><b>${fmtDate(c.date)}</b> · ${c.employee} · ${c.duration}s · <span class="badge ${statusBadgeClass(c.status)}">${c.status}</span></div>`).join("") : `<div class="muted" style="font-size:12.5px;">No calls logged yet.</div>`}
      </div>
      <div class="card">
        <div class="card-title">Meetings <small>${meetings.length}</small></div>
        ${meetings.length ? meetings.map(m=>`<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:12.5px;"><b>${m.type}</b><br><span class="muted">${fmtDate(m.date)} · ${m.time}</span></div>`).join("") : `<div class="muted" style="font-size:12.5px;">No meetings scheduled.</div>`}
      </div>
    </div>
    <div class="card" style="margin-top:14px;">
      <div class="card-title">Activity Timeline</div>
      <div class="timeline">
        <div class="tl-item"><div class="tl-dot"></div><div class="tl-content"><b>Lead created</b> via ${lead.source.replace("_"," ")}<div class="tl-time">${fmtDateTime(lead.createdAt)}</div></div></div>
        ${calls.map(c=>`<div class="tl-item"><div class="tl-dot"></div><div class="tl-content"><b>Call ${c.status.toLowerCase()}</b> with ${c.employee}<div class="tl-time">${fmtDateTime(c.date)}</div></div></div>`).join("")}
        ${meetings.map(m=>`<div class="tl-item"><div class="tl-dot"></div><div class="tl-content"><b>Meeting booked</b> — ${m.type}<div class="tl-time">${fmtDate(m.date)} ${m.time}</div></div></div>`).join("")}
      </div>
    </div>
  `;
  $("#backToLeads", wrap).addEventListener("click", ()=> navigate("leads"));
  $("#dCall", wrap).addEventListener("click", ()=> { toast(`Simulated outbound call started to ${lead.name}`); Store.logAction("Admin","Manual Call","Lead",lead.id); });
  $("#dWa", wrap).addEventListener("click", ()=> navigate("whatsapp"));
  $("#dMtg", wrap).addEventListener("click", ()=> { toast(`Meeting booking flow opened for ${lead.name}`); navigate("calendar"); });
  $("#dFollow", wrap).addEventListener("click", async ()=>{
    const next = daysAhead(2);
    if(backendConnected && lead._backendId){
      const res = await Backend.updateLead(lead._backendId, { next_follow_up: next });
      if(!res.ok){ toast("Backend: " + (res.error || "Could not update follow-up")); return; }
      toast("Follow-up created for 2 days from now");
      render();
      return;
    }
    lead.nextFollowUp = next;
    Store.save();
    Store.logAction("Admin","Create Follow-up","Lead",lead.id);
    toast("Follow-up created for 2 days from now");
    render();
  });
  return wrap;
}

/* ---------------- Customers ---------------- */
function renderCustomers(){
  const wrap = el(`<div class="view active"></div>`);
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const source = backendConnected ? Backend.getLeads() : Store.data.leads;
  const customers = source.filter(l => l.status === "CONVERTED").concat(source.slice(0,20));
  const uniq = [...new Map(customers.map(c=>[c.id,c])).values()].slice(0,30);
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Customers</h2><div class="page-sub">${uniq.length} customers on record${backendConnected ? ' — derived from real leads (no separate Customers backend yet)' : ''}</div></div>
      <button class="btn btn-gold" id="btnAddCustomerPage">+ Add Customer</button></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Name</th><th>Shop</th><th>Phone</th><th>Location</th><th>Type</th><th>Status</th></tr></thead>
      <tbody>${uniq.length ? uniq.map(c=>`<tr data-id="${c.id}"><td><b>${c.name}</b></td><td>${c.shop}</td><td>${c.phone}</td><td>${c.location}</td><td class="muted">${c.tags.includes("Bulk Buyer")?"Wholesale":"Retail"}</td><td><span class="badge b-active">Active</span></td></tr>`).join("") : `<tr><td colspan="6"><div class="empty"><b>No customers yet</b>Convert a lead, or add leads on the Leads page.</div></td></tr>`}</tbody>
    </table></div>
  `;
  $("#btnAddCustomerPage", wrap).addEventListener("click", ()=> openAddLeadModal(backendConnected, true));
  $all("tbody tr[data-id]", wrap).forEach(row=> row.addEventListener("click", ()=> navigate("leadDetail",{leadDetailId: row.dataset.id})));
  return wrap;
}

/* ---------------- Connect WhatsApp (QR scan / Phone number + OTP) + Add Customer ---------------- */
let waConnTab = "qr";
let waOtpSent = false;
let waCodeVerified = false;
let waCoexRetry = false;
let waPoll = null;
let waBusy = false;
let waConnMsg = "";
let waConnBad = false;
let waCredsSeeded = false;
const waForm = { waba:"", token:"", calling:false, cc:"91", phone:"", vname:"", method:"SMS", cloudOnly:false, otp:"", pin:"" };
const waDigits = (v)=> String(v||"").replace(/\D/g,"");
const waVal = (id)=> { const e = $("#"+id); return e ? e.value.trim() : ""; };
const WaRules = (typeof WaConnect !== "undefined") ? WaConnect : {
  credentialError: (w,t)=> (!String(w||"").trim() || !String(t||"").trim()) ? "WABA ID and access token are required." : null,
  phoneError: (cc, phone)=> (!waDigits(cc) || waDigits(phone).length < 6) ? "Enter a country code and phone number." : null,
  otpPinError: (otp, pin)=> (/^\d{6}$/.test(String(otp||"").trim()) && /^\d{6}$/.test(String(pin||"").trim())) ? null : "Enter a 6-digit OTP and a 6-digit PIN.",
};

function captureWaForm(){
  const take = (id, key, box)=>{ const e = document.getElementById(id); if(!e) return; waForm[key] = box ? !!e.checked : e.value; };
  take("waWaba","waba"); take("waToken","token"); take("waCalling","calling", true);
  take("waCc","cc"); take("waPhone","phone"); take("waVName","vname"); take("waMethod","method");
  take("waCloudOnly","cloudOnly", true); take("waOtp","otp"); take("waPin","pin");
}
function setWaMsg(text, bad){
  waConnMsg = text || "";
  waConnBad = !!bad;
  const node = document.getElementById("waConnMsg");
  if(node){ node.textContent = waConnMsg; node.style.color = waConnBad ? "var(--rose)" : "inherit"; }
}
function metaHostOk(){
  return !!(window.AIJewelCoexistence && AIJewelCoexistence.hostAccepted && AIJewelCoexistence.hostAccepted(location));
}
function publicCrmOrigin(coex){
  try { return coex && coex.webhookUrl ? new URL(coex.webhookUrl).origin : ""; } catch(e) { return ""; }
}
function coexHelp(coex){
  const lines = [];
  if(waForm.cloudOnly) lines.push("The checkbox is on. It applies only to Send OTP, which disconnects the WhatsApp Business mobile app. Leave it off. Connect existing WhatsApp Business app does not use that checkbox, does not send an OTP, and does not register the number.");
  if(location.protocol !== "https:") lines.push("This page is " + location.origin + ". Meta opens the blank facebook.com/dialog/oauth/business/cancel/ page from here because Embedded Signup requires HTTPS and a Business portfolio was not selected. The button will not open Meta again until this page is HTTPS.");
  if(location.protocol === "https:" && !metaHostOk()){
    const pub = publicCrmOrigin(coex);
    let host = "the public hostname";
    try { if(pub) host = new URL(pub).hostname; } catch(e) {}
    lines.push("Meta rejects \"" + location.hostname + "\" in App Domains. The value must contain a top-level domain such as .com, .org, or .dev. Do not enter localhost. Open " + (pub ? pub + "/" : "the public HTTPS address") + " in Chrome or Edge. App Domains: " + host + ". JavaScript SDK allowed domain: " + host + ". Valid OAuth Redirect URI: " + (pub ? pub + "/" : "that address with a trailing slash") + ". Facebook is not opened from this page.");
  }
  if(!coex) lines.push("Waiting for the backend to report coexistence setup.");
  else if(!coex.ready){
    const steps = (coex.steps || []).join("\n");
    const el = coex.eligibility || {};
    lines.push("Embedded Signup coexistence cannot launch yet. Missing: " + (coex.missing || []).join(", ") + "." + (steps ? "\n" + steps : ""));
    if(el.numberOnBizAppAndCloud === true) lines.push("Meta already reports this number on the WhatsApp Business app and Cloud API. That is not the same as a complete Embedded Signup / history-sync setup.");
    lines.push("Meta docs require Tech Provider or Solution Partner approval for WhatsApp Business app onboarding. Business Verification is not submitted. This screen will not fake a Configuration ID or register the number.");
    if(coex.solutionPartner && coex.solutionPartner.message) lines.push(coex.solutionPartner.message);
  } else {
    let text = metaHostOk()
      ? "Click Connect existing WhatsApp Business app. Allow the Facebook window, sign in, and select the Business. The number connects only after Meta confirms it. This button does not send an OTP."
      : "The server has the App ID and Embedded Signup configuration ID. Use Connect existing WhatsApp Business app. Meta's window must finish with the Business App coexistence event, and the server must read is_on_biz_app=true and platform_type=CLOUD_API before this number is marked connected. This button does not send an OTP or call register.";
    if(!metaHostOk() && Array.isArray(coex.appDomains) && coex.appDomains.length === 0) text += " Meta reports App Domains is empty, so this button will not open Facebook.";
    else if(!metaHostOk() && Array.isArray(coex.appDomains) && coex.appDomains.length) text += " Meta App Domains: " + coex.appDomains.join(", ") + ".";
    if(!metaHostOk() && coex.websiteUrlSet === false && Array.isArray(coex.appDomains) && coex.appDomains.length === 0) text += " Meta reports the Website URL is empty, so this button will not open Facebook.";
    if(coex.recorded) text += " A previous check is stored" + (coex.recordedAt ? " (" + coex.recordedAt + ")" : "") + ". That is not a new Meta confirmation.";
    lines.push(text);
  }
  if(coex && coex.warnings && coex.warnings.length) lines.push(coex.warnings.join("\n"));
  return lines.join("\n");
}

window.onWaConnChange = function(){
  if(state.waModalOpen) updateQrPanel();
  else if(state.view === "whatsapp") render();
};

function closeConnectModal(){
  captureWaForm();
  waForm.token = ""; waForm.otp = ""; waForm.pin = "";
  waOtpSent = false; waCodeVerified = false; waCoexRetry = false; waBusy = false; waCredsSeeded = false;
  $("#modalBg").classList.remove("open");
  clearInterval(waPoll); waPoll = null;
  state.waModalOpen = false;
  if(state.view === "whatsapp") render();
}

function openConnectWhatsApp(){
  if(typeof Backend === "undefined" || !Backend.isOnline()){
    toast("Backend is not running. Start it (npm run dev in whatsapp-integration) and reload this page.");
    return;
  }
  // Never reopen stuck on a previous Meta wait.
  if(waBusy && typeof AIJewelCoexistence !== "undefined" && AIJewelCoexistence.cancelWait){
    try { AIJewelCoexistence.cancelWait("Previous coexistence wait was cleared. Use Connect existing WhatsApp Business app again."); } catch (e) {}
  }
  waBusy = false;
  state.waModalOpen = true;
  drawConnectModal();
  Backend.refreshConnection().then(()=>{
    if(state.waModalOpen) drawConnectModal();
    const co = Backend.getConnection() && Backend.getConnection().coexistence;
    if(co && window.AIJewelCoexistence && AIJewelCoexistence.prepare) AIJewelCoexistence.prepare(co);
  });
  // QR codes refresh every ~20s on WhatsApp's side — poll so the panel always shows the latest one.
  // Avoid hammering Meta while credentials are invalid / rate-limited.
  waPoll = setInterval(()=> Backend.refreshConnection().then(()=>{ if(state.waModalOpen) updateQrPanel(); }), 15000);
}

function qrPanelHTML(){
  const c = Backend.getConnection() || {};
  const q = c.qr || { status:"disconnected" };
  if(q.status === "connected"){
    return `<div style="text-align:center;padding:10px 0;"><div style="font-size:34px;">✅</div>
      <b>Linked as +${q.phone || ""}</b>
      <p class="muted" style="font-size:12px;margin:6px 0 12px;">Messages you send from the CRM go out from this WhatsApp number.</p>
      <button class="btn" id="waQrLogout">Disconnect</button></div>`;
  }
  if(q.status === "qr" && q.qr){
    return `<div style="text-align:center;"><img src="${q.qr}" width="240" height="240" alt="WhatsApp QR" style="background:#fff;border-radius:10px;padding:8px;">
      <p class="muted" style="font-size:12px;margin-top:8px;">QR refreshes automatically. Waiting for scan…</p></div>`;
  }
  if(q.status === "connecting"){
    return `<p class="muted" style="text-align:center;padding:24px 0;">Starting WhatsApp connection…</p>`;
  }
  return `${q.error ? `<p style="color:var(--rose);font-size:12.5px;">${q.error}</p>` : ""}
    <div style="text-align:center;padding:8px 0;"><button class="btn btn-gold" id="waQrStart">Generate QR</button></div>`;
}

function updateQrPanel(){
  const box = $("#waQrPanel");
  if(!box) return;
  box.innerHTML = qrPanelHTML();
  bindQrPanel();
}

function bindQrPanel(){
  const start = $("#waQrStart");
  if(start) start.addEventListener("click", async ()=>{
    start.disabled = true; start.textContent = "Starting…";
    const r = await Backend.qrStart();
    if(!r.ok) toast("Backend: " + (r.error || "Could not start QR"));
    updateQrPanel();
  });
  const out = $("#waQrLogout");
  if(out) out.addEventListener("click", async ()=>{ await Backend.qrLogout(); updateQrPanel(); });
}

function drawConnectModal(){
  captureWaForm();
  const c = Backend.getConnection() || {};
  const cloud = c.cloud || {};
  const coex = c.coexistence || null;
  if(!waCredsSeeded && cloud.wabaId && !waForm.waba){ waForm.waba = cloud.wabaId; waCredsSeeded = true; }
  // Do not keep a WABA id in the display-name field (easy paste mix-up).
  if(/^\d{10,20}$/.test(String(waForm.vname || "").trim())) waForm.vname = cloud.verifiedName || "ai jewellery";
  if(!waForm.vname && cloud.verifiedName) waForm.vname = cloud.verifiedName;
  const cloudLive = c.mode === "cloud" && cloud.phoneNumberId && cloud.authenticated === true && cloud.connected === true;
  const bg = $("#modalBg");
  const tabBtn = (id,label)=> `<button class="btn btn-sm ${waConnTab===id?'btn-gold':''}" data-tab="${id}">${label}</button>`;
  const esc = (v)=> waEsc(v);

  const qrTab = `
    <div class="card" style="background:var(--panel-2);padding:12px;font-size:12.5px;">
      <b>Steps:</b> open WhatsApp on your phone → <b>Settings → Linked devices → Link a device</b> → scan this QR.
    </div>
    <div id="waQrPanel">${qrPanelHTML()}</div>
    <p class="muted" style="font-size:11.5px;">⚠ Unofficial method (same as WhatsApp Web). Chat and messaging work; <b>voice/video calls cannot be placed</b> this way, and heavy bulk messaging can get a number banned.</p>`;

  const otpTab = `
    ${cloudLive ? `<div class="card" style="background:var(--panel-2);padding:12px;font-size:12.5px;"><b>Cloud API already connected</b> — ${esc(cloud.displayPhoneNumber || cloud.phoneNumberId)}. Token is from server <code>.env</code>. Do <b>not</b> paste a token, Save credentials, Send OTP, or Verify &amp; Connect. ${coex && coex.ready === true ? "To keep the WhatsApp Business mobile app, use <b>Connect existing WhatsApp Business app</b> below — open this CRM on the public HTTPS host (ngrok), not localhost." : "Coexistence button stays hidden until META_EMBEDDED_SIGNUP_CONFIG_ID is set."}</div>` : ""}
    ${!cloudLive && cloud.authMessage ? `<div style="color:var(--rose);font-size:12.5px;">${esc(cloud.authMessage)} The number is not connected.</div>` : ""}
    ${!cloudLive && cloud.hasCredentials ? `<div class="muted" style="font-size:12px;">A token is already on the server for WABA ${esc(cloud.wabaId)}. ${cloud.authenticated === true ? "Leave the token field empty. Pasting another token replaces this one." : "Meta has not accepted it, so the number is not connected."}</div>` : ""}
    ${cloud.testNumber ? `<div style="color:var(--rose);font-size:12.5px;">Saved phone number ID ${esc(cloud.phoneNumberId)} is Meta's test number${cloud.displayPhoneNumber ? " " + esc(cloud.displayPhoneNumber) : ""}. The business number is not connected, and no WhatsApp call is placed from this ID.</div>` : ""}
    <div class="field"><label>WhatsApp Business Account (WABA) ID</label><input id="waWaba" value="${esc(waForm.waba)}" placeholder="From Meta Business Manager" autocomplete="off" ${cloudLive ? "disabled" : ""}></div>
    <div class="field"><label>Permanent access token</label><input id="waToken" type="password" value="${cloudLive ? "" : esc(waForm.token)}" placeholder="${cloudLive ? "Not needed — already connected via .env" : "Access token"}" autocomplete="off" ${cloudLive ? "disabled" : ""}></div>
    <label style="font-size:12.5px;display:flex;gap:6px;align-items:center;"><input type="checkbox" id="waCalling" ${waForm.calling ? "checked" : ""} ${cloudLive ? "disabled" : ""}> Enable Calling API only if Meta WhatsApp &gt; Calling shows approved (do not assume)</label>
    <button class="btn btn-sm" id="waSaveCreds" style="align-self:flex-start;" ${waBusy || cloudLive ? "disabled" : ""}>${cloudLive ? "Already connected" : "Save credentials"}</button>
    <div class="field-row">
      <div class="field"><label>Country code</label><input id="waCc" value="${esc(waForm.cc)}" inputmode="numeric" autocomplete="off"></div>
      <div class="field"><label>Phone number</label><input id="waPhone" value="${esc(waForm.phone)}" placeholder="9876543210" inputmode="numeric" autocomplete="off"></div>
    </div>
    <div class="field-row">
      <div class="field"><label>Business display name</label><input id="waVName" value="${esc(waForm.vname)}" placeholder="AIJewel" autocomplete="off"></div>
      <div class="field"><label>Send OTP by</label><select id="waMethod"><option value="SMS"${waForm.method==="SMS"?" selected":""}>SMS</option><option value="VOICE"${waForm.method==="VOICE"?" selected":""}>Voice call</option></select></div>
    </div>
    <label style="font-size:12.5px;display:flex;gap:6px;align-items:flex-start;"><input type="checkbox" id="waCloudOnly" ${waForm.cloudOnly ? "checked" : ""}> <span>This number is not on the WhatsApp Business app. I understand registration is Cloud API only and disconnects the mobile app.</span></label>
    ${(coex && coex.ready === true) ? `<div class="card" style="background:var(--panel-2);padding:12px;font-size:12.5px;">
      <b>Keep this number on the WhatsApp Business app</b>
      <p id="waCoexHelp" class="muted" style="font-size:12px;white-space:pre-wrap;margin:6px 0;"></p>
      <div class="btn-row" style="gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm" id="waCoexStart" ${waBusy || !metaHostOk() || (coex && Array.isArray(coex.appDomains) && coex.appDomains.length === 0) ? "disabled" : ""}>${waBusy ? "Waiting for Meta…" : (waCoexRetry ? "Retry" : "Connect existing WhatsApp Business app")}</button>
        ${waBusy ? `<button class="btn btn-sm" id="waCoexCancel" type="button">Stop wait</button>` : ""}
      </div>
    </div>` : `<div class="muted" style="font-size:12px;">Connect existing WhatsApp Business app is hidden until META_EMBEDDED_SIGNUP_CONFIG_ID is set. Cloud messaging does not need that ID. No Meta signup URL is generated while it is empty.</div>`}
    <p id="waConnMsg" style="font-size:12.5px;white-space:pre-wrap;margin:0;"></p>
    <button class="btn btn-gold btn-sm" id="waSendOtp" style="align-self:flex-start;" ${waBusy || !waForm.cloudOnly || (c.otpRetryAt && Date.parse(c.otpRetryAt) > Date.now()) ? "disabled" : ""}>Send OTP</button>
    <div class="field-row">
      <div class="field"><label>OTP received</label><input id="waOtp" maxlength="6" inputmode="numeric" value="${esc(waForm.otp)}" placeholder="6-digit code" autocomplete="off"></div>
      <div class="field"><label>Set a 6-digit PIN</label><input id="waPin" maxlength="6" inputmode="numeric" type="password" value="${esc(waForm.pin)}" placeholder="you choose" autocomplete="off"></div>
    </div>
    <p class="muted" style="font-size:11.5px;margin:0;">The PIN is the Cloud API two-step verification PIN you choose. Meta stores it. Typing the OTP or the PIN does not connect the number until Verify &amp; Connect returns a confirmed result.</p>
    <button class="btn btn-gold btn-sm" id="waVerify" style="align-self:flex-start;" ${waBusy || !(window.WaConnect && WaConnect.verifyReady({ busy: waBusy, cloudOnly: waForm.cloudOnly, pin: waForm.pin, otp: waForm.otp, codeVerified: waCodeVerified, otpRequested: waOtpSent })) ? "disabled" : ""}>Verify &amp; Connect</button>
    <p class="muted" style="font-size:11.5px;">Send OTP and Verify &amp; Connect run Cloud API registration only when the checkbox above is on. That path disconnects the WhatsApp Business mobile app. Leave the checkbox off to keep the app, and use Connect existing WhatsApp Business app. The server still refuses registration if Meta says the number is on the Business app. Voice calls need separate Calling API approval.</p>`;

  bg.innerHTML = `
    <div class="modal" style="width:520px;">
      <div class="modal-head"><h3>Connect WhatsApp</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <div class="btn-row">${tabBtn("qr","📷 Scan QR")}${tabBtn("otp","📱 Phone number + OTP")}</div>
        ${waConnTab === "qr" ? qrTab : otpTab}
      </div>
    </div>`;
  bg.classList.add("open");
  const help = document.getElementById("waCoexHelp");
  if(help) help.textContent = coexHelp(coex);
  // Drop stale Save-credentials errors once Cloud is already connected via .env.
  if(cloudLive && waConnBad){ waConnMsg = ""; waConnBad = false; }
  setWaMsg(waConnMsg, waConnBad);

  $("#modalClose").addEventListener("click", closeConnectModal);
  $all("[data-tab]", bg).forEach(b=> b.addEventListener("click", ()=>{ captureWaForm(); waConnTab = b.dataset.tab; drawConnectModal(); }));
  const cloudOnlyBox = $("#waCloudOnly");
  if(cloudOnlyBox) cloudOnlyBox.addEventListener("change", ()=>{ captureWaForm(); drawConnectModal(); });
  ["waOtp", "waPin"].forEach((id)=>{
    const el = document.getElementById(id);
    if(!el) return;
    el.addEventListener("input", ()=>{
      captureWaForm();
      const btn = document.getElementById("waVerify");
      if(!btn || waBusy || !window.WaConnect) return;
      btn.disabled = !WaConnect.verifyReady({ busy: waBusy, cloudOnly: waForm.cloudOnly, pin: waForm.pin, otp: waForm.otp, codeVerified: waCodeVerified, otpRequested: waOtpSent });
    });
  });
  bindQrPanel();

  const save = $("#waSaveCreds");
  if(save) save.addEventListener("click", async ()=>{
    if(waBusy) return;
    if(cloudLive){
      setWaMsg("Cloud API is already connected from META_ACCESS_TOKEN in .env. Close this dialog. Do not paste another token here.", false);
      return;
    }
    captureWaForm();
    const calling = $("#waCalling") ? $("#waCalling").checked : false;
    if(!waForm.token && cloud.hasCredentials){
      setWaMsg("Enter a new access token to replace the one already stored. Nothing was changed.", true);
      return;
    }
    if(window.WaConnect && WaConnect.cleanToken) waForm.token = WaConnect.cleanToken(waForm.token);
    const problem = WaRules.credentialError(waForm.waba, waForm.token);
    if(problem){ setWaMsg(problem, true); return; }
    waBusy = true; save.disabled = true; save.textContent = "Saving…";
    const r = await Backend.cloudCredentials(waForm.waba.trim(), waForm.token, calling);
    waBusy = false;
    if(!r.ok) setWaMsg(r.error || "Meta did not accept these credentials. Nothing was saved.", true);
    else {
      const tokenInput = document.getElementById("waToken");
      if(tokenInput) tokenInput.value = "";
      waForm.token = "";
      if(r.data && r.data.persisted) setWaMsg("Meta accepted the credentials and the server saved them.", false);
      else setWaMsg((r.data && r.data.note) || "Meta accepted the credentials, but they were not saved to disk.", true);
    }
    drawConnectModal();
  });
  const send = $("#waSendOtp");
  if(send) send.addEventListener("click", async ()=>{
    if(waBusy) return;
    captureWaForm();
    if(c.otpRetryAt && Date.parse(c.otpRetryAt) > Date.now()){
      setWaMsg("Meta asked to wait until " + c.otpRetryAt + " before another OTP request. No new OTP was sent and the number was not registered.", true);
      return;
    }
    if(waForm.cloudOnly !== true){
      setWaMsg("Send OTP was not sent. Leave the checkbox off to keep the WhatsApp Business mobile app, and use Connect existing WhatsApp Business app. No OTP was requested.", true);
      return;
    }
    const phoneErr = WaRules.phoneError(waForm.cc, waForm.phone);
    if(phoneErr){ setWaMsg(phoneErr, true); return; }
    if(!waForm.vname.trim()){
      setWaMsg("Business display name is required for Cloud API registration. No OTP was requested.", true);
      return;
    }
    waBusy = true; send.disabled = true; send.textContent = "Sending…";
    const r = await Backend.otpRequest({ countryCode: waForm.cc, phone: waForm.phone, verifiedName: waForm.vname, method: waForm.method, confirmCloudOnlyRegistration: waForm.cloudOnly === true });
    waBusy = false;
    if(r.ok && r.data && r.data.alreadyVerified){
      waOtpSent = false;
      waCodeVerified = true;
      setWaMsg(r.data.message || "Meta already verified this number. No new OTP was sent. The number is not connected.", false);
    } else if(r.ok && r.data && r.data.otpRequested){
      waOtpSent = true;
      waCodeVerified = false;
      waForm.otp = "";
      setWaMsg(r.data.message || "Meta accepted the OTP request. The number is not connected yet.", false);
    } else if(r.ok){
      waOtpSent = false;
      setWaMsg((r.data && r.data.message) || "Meta did not send an OTP. The number was not registered.", false);
    } else {
      waOtpSent = false;
      setWaMsg(r.error || "Could not send OTP. Nothing was registered.", true);
    }
    drawConnectModal();
  });
  const ver = $("#waVerify");
  if(ver) ver.addEventListener("click", async ()=>{
    if(waBusy) return;
    captureWaForm();
    if(waForm.cloudOnly !== true){
      setWaMsg("Verify was not sent. The checkbox is off, so nothing was registered and the WhatsApp Business app was not disconnected.", true);
      return;
    }
    const problem = waCodeVerified ? (!/^\d{6}$/.test(waForm.pin.trim()) ? "Enter the 6-digit two-step PIN. The OTP was already verified by Meta. Entering the PIN does not connect the number until Meta accepts registration." : null) : WaRules.otpPinError(waForm.otp, waForm.pin);
    if(problem){ setWaMsg(problem, true); return; }
    waBusy = true; ver.disabled = true; ver.textContent = "Verifying…";
    const r = await Backend.otpVerify(waForm.otp.trim(), waForm.pin.trim(), waForm.cloudOnly === true);
    waBusy = false;
    if(r.ok && r.data && r.data.connected){
      waOtpSent = false;
      const otpInput = document.getElementById("waOtp");
      const pinInput = document.getElementById("waPin");
      if(otpInput) otpInput.value = "";
      if(pinInput) pinInput.value = "";
      waForm.otp = ""; waForm.pin = "";
      setWaMsg(r.data.message || "Meta confirmed this number.", false);
    } else {
      if(r.data && r.data.otpVerified === true) waCodeVerified = true;
      setWaMsg((r.ok ? (r.data && r.data.message) : r.error) || "Verification failed. The number was not marked connected.", true);
    }
    drawConnectModal();
  });
  const coexBtn = $("#waCoexStart");
  const coexCancel = $("#waCoexCancel");
  if(coexCancel) coexCancel.addEventListener("click", ()=>{
    if(typeof AIJewelCoexistence !== "undefined" && AIJewelCoexistence.cancelWait){
      AIJewelCoexistence.cancelWait("Coexistence wait was stopped. Close any Facebook cancel tab, then use Retry. The number was not marked connected. Nothing was registered.");
    } else {
      waBusy = false; waCoexRetry = true;
      setWaMsg("Coexistence wait was stopped. Use Retry. The number was not marked connected. Nothing was registered.", true);
      drawConnectModal();
    }
  });
  if(coexBtn) coexBtn.addEventListener("click", async ()=>{
    if(waBusy) return;
    captureWaForm();
    if(!coex || coex.ready !== true || coex.secretUsable !== true){
      setWaMsg(coexHelp(coex), true);
      return;
    }
    if(typeof AIJewelCoexistence === "undefined"){
      setWaMsg("The coexistence script did not load. Reload this page. Nothing was changed.", true);
      return;
    }
    waBusy = true; waCoexRetry = false; coexBtn.disabled = true; coexBtn.textContent = "Waiting for Meta…";
    if(state.waModalOpen) drawConnectModal();
    setWaMsg("Checking the Meta app settings. Facebook opens only when this page is HTTPS and App Domains is set. Open this CRM on the public ngrok HTTPS host in Chrome or Edge. The number is not connected until Meta finishes and the server confirms coexistence.", false);
    let result = null;
    try {
      result = await AIJewelCoexistence.start(coex, (text)=> setWaMsg(text, /not connected|not marked|Retry|cancel|Stop wait/i.test(text||"")));
    } catch (e) {
      result = { ok: false, message: (e && e.message) || "Coexistence stopped unexpectedly. Nothing was registered." };
    }
    waBusy = false;
    if(result && result.ok){ waCoexRetry = false; waForm.otp = ""; waForm.pin = ""; setWaMsg(result.message, false); }
    else { waCoexRetry = true; setWaMsg((result && result.message) || "Coexistence was not confirmed. Use Retry. The number was not marked connected.", true); }
    await Backend.refreshConnection();
    if(state.waModalOpen) drawConnectModal();
  });
}

const WA_COUNTRIES = [["India","91"],["United Arab Emirates","971"],["United States","1"],["United Kingdom","44"],["Singapore","65"],["Saudi Arabia","966"],["Qatar","974"],["Kuwait","965"],["Oman","968"],["Bahrain","973"],["Malaysia","60"],["Sri Lanka","94"],["Bangladesh","880"],["Nepal","977"],["Australia","61"],["Canada","1"]];

function openAddCustomer(){
  if(typeof Backend === "undefined" || !Backend.isOnline()){ toast("Backend is not running — start it to add real WhatsApp customers."); return; }
  const bg = $("#modalBg");
  bg.innerHTML = `
    <div class="modal">
      <div class="modal-head"><h3>Add Customer to WhatsApp</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <div class="field"><label>Name</label><input id="acName" placeholder="Ravi Kumar"></div>
        <div class="field"><label>Shop (optional)</label><input id="acShop" placeholder="Ravi Jewellers"></div>
        <div class="field-row">
          <div class="field"><label>Country</label><select id="acCountry">${WA_COUNTRIES.map(c=>`<option value="${c[1]}" data-name="${c[0]}">${c[0]}</option>`).join("")}</select></div>
          <div class="field"><label>Country Code</label><input id="acCode" value="91" placeholder="91"></div>
        </div>
        <div class="field"><label>Phone Number</label><input id="acPhone" placeholder="98765 43210"></div>
      </div>
      <div class="modal-foot"><button class="btn" id="modalCancel">Cancel</button><button class="btn btn-gold" id="acSave">Add &amp; Open Chat</button></div>
    </div>`;
  bg.classList.add("open");
  const close = ()=> bg.classList.remove("open");
  $("#modalClose").addEventListener("click", close);
  $("#modalCancel").addEventListener("click", close);
  $("#acCountry").addEventListener("change", ()=>{ $("#acCode").value = $("#acCountry").value; });
  bg.querySelectorAll("input").forEach(i=> i.addEventListener("keydown", (e)=>{ if(e.key === "Enter") $("#acSave").click(); }));
  $("#acSave").addEventListener("click", async ()=>{
    const name = waVal("acName"), phone = waVal("acPhone"), cc = waDigits(waVal("acCode"));
    const sel = $("#acCountry"), country = sel.options[sel.selectedIndex].dataset.name;
    if(!name){ toast("Enter the customer's name"); return; }
    if(!cc){ toast("Enter the country code"); return; }
    if(waDigits(phone).length < 6){ toast("Enter a valid phone number"); return; }
    const res = await Backend.createContact(phone, name, cc);
    if(!res.ok){ toast("Backend: " + (res.error || "Could not add customer")); return; }
    // Also keep it in Leads/Customers (a duplicate-phone 409 is fine — it already exists there).
    await Backend.createLead({ name, phone: "+" + res.data.contact.wa_id, shop: waVal("acShop"), location: country, source: "WHATSAPP", status: "NEW", notes: "Added from WhatsApp page" });
    state.activeConvo = res.data.conversationId;
    state.waSearch = "";
    close();
    toast(res.data.existing ? "This customer already had a chat — opened it" : "Customer added — chat is ready");
    render();
  });
}

/* ---------------- WhatsApp chat Import / Export ---------------- */
const waEsc = (v)=> String(v==null?"":v).replace(/[&<>"']/g, ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
let waSending = false; // a message is on its way to the backend
let waDrafting = false; // an AI reply draft is being generated
const waStatus = (st, err)=> st === "DEMO" ? "Demo — not sent to WhatsApp" : (st === "FAILED" && err ? "FAILED — " + waEsc(err) : st);
// ── Auto AI reply ───────────────────────────────────────────────────────────
// When enabled, the backend sends an AI answer to new customer WhatsApp messages automatically.
// Opening a chat with an unanswered customer message also triggers one send attempt.
const waAutoAiOn = ()=>{
  if(typeof Backend !== "undefined" && Backend._ai && typeof Backend._ai.autoReply === "boolean") return Backend._ai.autoReply;
  try{ return localStorage.getItem("aijewel_auto_ai") !== "off"; }catch(e){ return true; }
};
const waSetAutoAi = async (on)=>{
  try{ localStorage.setItem("aijewel_auto_ai", on ? "on" : "off"); }catch(e){}
  if(typeof Backend !== "undefined" && Backend.setAiAutoReply){
    const r = await Backend.setAiAutoReply(!!on).catch(()=>({ ok:false }));
    if(r.ok && Backend._ai) Backend._ai.autoReply = !!on;
  }
};
async function waAutoDraft(active){
  if(waSending || waDrafting || !active._backendId || !waAutoAiOn()) return;
  state.waDraft = state.waDraft || {}; state.waAutoDone = state.waAutoDone || {};
  const last = active.messages[active.messages.length-1];
  if(!last || last.from !== "customer") return;
  if(Date.now() - Date.parse(last.time) > 24*3600*1000) return;        // older than WhatsApp's 24h reply window
  if(state.waAutoDone[active.leadId] === last.id) return;              // one attempt per customer message
  if((state.waDraft[active.leadId] || "").trim()) return;              // never overwrite what you typed
  state.waAutoDone[active.leadId] = last.id;
  if(typeof Backend !== "undefined" && Backend._ai && Backend._ai.configured === false) return; // AI not set up: stay quiet
  waDrafting = true;
  if(state.view === "whatsapp") render();
  const res = await Backend.aiReply(active._backendId, true).catch(()=>({ ok:false, error:"Could not reach the backend" }));
  waDrafting = false;
  if(res.ok && res.data && res.data.sent){
    state.waDraft[active.leadId] = "";
    toast("AI replied to " + active.name + " on WhatsApp");
    if(typeof Backend !== "undefined" && Backend.refreshConversations) await Backend.refreshConversations().catch(()=>{});
  } else if(res.ok && res.data && res.data.reply && !res.data.sent){
    state.waDraft[active.leadId] = res.data.reply;
    toast("AI draft ready for " + active.name + " — press Send");
  } else if(res.error && !/already_answered|already_replied|auto_reply_off|not_text_question/i.test(String(res.error))){
    toast("Auto AI reply: " + res.error);
  }
  if(state.view === "whatsapp") render();
}
const waLooksLikePhone = (v)=> /^\+?[\d\s\-()]{8,}$/.test(String(v||""));
function waBufToBase64(buf){
  const bytes = new Uint8Array(buf); let bin = ""; const chunk = 0x8000;
  for(let i=0;i<bytes.length;i+=chunk) bin += String.fromCharCode.apply(null, bytes.subarray(i, i+chunk));
  return btoa(bin);
}

// Import a chat exported from the WhatsApp phone app (Export chat → .txt / .zip).
// History is stored exactly as exported; afterwards the conversation works like any other (chat + reply).
function openImportChat(){
  if(typeof Backend === "undefined" || !Backend.isOnline()){ toast("Backend is not running — start it to import WhatsApp chats."); return; }
  let b64 = null, preview = null;
  const bg = $("#modalBg");
  bg.innerHTML = `
    <div class="modal">
      <div class="modal-head"><h3>Import WhatsApp Chat</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <p class="muted" style="font-size:12.5px;">On the phone: open the customer's chat → ⋮ (or contact name) → <b>Export chat</b> → <b>Without media</b>. Choose the saved <b>.txt</b> or <b>.zip</b> file below. Messages are imported exactly as they are, and you can reply from the CRM right after.</p>
        <div class="field"><label>Chat file (.txt or .zip)</label><input type="file" id="icFile" accept=".txt,.zip,text/plain,application/zip"></div>
        <div id="icInfo" class="muted" style="font-size:12.5px;"></div>
        <div id="icForm" style="display:none;">
          <div class="field"><label>Which name is you (the business)?</label><select id="icMe"></select></div>
          <div class="field"><label>Customer name</label><input id="icName" placeholder="Ravi Kumar"></div>
          <div class="field-row">
            <div class="field"><label>Country</label><select id="icCc"><option value="IN">India +91</option><option value="AE">UAE +971</option><option value="US">USA +1</option><option value="GB">UK +44</option><option value="SG">Singapore +65</option></select></div>
            <div class="field"><label>Customer's WhatsApp number</label><input id="icPhone" placeholder="98765 43210"></div>
          </div>
        </div>
      </div>
      <div class="modal-foot"><button class="btn" id="modalCancel">Cancel</button><button class="btn btn-gold" id="icGo" disabled>Import &amp; Open Chat</button></div>
    </div>`;
  bg.classList.add("open");
  const close = ()=> bg.classList.remove("open");
  $("#modalClose").addEventListener("click", close);
  $("#modalCancel").addEventListener("click", close);

  const info = $("#icInfo"), form = $("#icForm"), go = $("#icGo"), meSel = $("#icMe");
  const otherOf = (me)=> (preview.participants.find(p=> p.name !== me) || {}).name || "";
  const syncCustomer = ()=>{
    const other = otherOf(meSel.value);
    $("#icName").value = other && !waLooksLikePhone(other) ? other : "";
    if(other && waLooksLikePhone(other)) $("#icPhone").value = "+" + other.replace(/\D/g,"");
  };

  $("#icFile").addEventListener("change", async (e)=>{
    const file = e.target.files[0];
    form.style.display = "none"; go.disabled = true; preview = null; b64 = null;
    if(!file){ info.textContent = ""; return; }
    info.textContent = "Reading " + file.name + "…";
    b64 = waBufToBase64(await file.arrayBuffer());
    const res = await Backend.previewChatImport(b64);
    if(!res.ok){ info.textContent = ""; toast("Backend: " + (res.error || "Could not read this chat file")); return; }
    preview = res.data;
    if(preview.isGroup){ info.textContent = "This looks like a group chat (" + preview.participants.length + " people). Import a one-to-one customer chat instead."; return; }
    info.textContent = preview.messageCount + " messages found" + (preview.participants.length ? " · " + preview.participants.map(p=> p.name + " (" + p.count + ")").join(" · ") : "");

    meSel.innerHTML = "";
    preview.participants.forEach(p=>{ const o = document.createElement("option"); o.value = p.name; o.textContent = p.name; meSel.appendChild(o); });
    // Best guess for "me": the participant that is not the contact named in the file name / not a bare phone number.
    const m = file.name.match(/WhatsApp Chat (?:with|-) (.+?)(?: \(\d+\))?\.(?:txt|zip)$/i);
    const cust = m ? m[1].trim().toLowerCase() : (preview.participants.find(p=> waLooksLikePhone(p.name)) || {name:""}).name.toLowerCase();
    const guess = preview.participants.find(p=> p.name.toLowerCase() !== cust) || preview.participants[0];
    if(guess) meSel.value = guess.name;
    syncCustomer();
    if(preview.suggestedPhone && !$("#icPhone").value) $("#icPhone").value = "+" + preview.suggestedPhone;
    form.style.display = ""; go.disabled = false;
  });
  meSel.addEventListener("change", syncCustomer);

  go.addEventListener("click", async ()=>{
    const phone = waVal("icPhone"), name = waVal("icName");
    if(!phone){ toast("Enter the customer's WhatsApp number"); return; }
    go.disabled = true; toast("Importing chat…");
    const res = await Backend.importChat({ fileBase64: b64, phone, countryCode: waVal("icCc"), name, businessName: meSel.value, tzOffsetMinutes: new Date().getTimezoneOffset() });
    go.disabled = false;
    if(!res.ok){ toast("Backend: " + (res.error || "Import failed")); return; }
    // Keep it in Leads/Customers too, same as Add Customer (a duplicate-phone 409 is fine).
    await Backend.createLead({ name: name || (res.data.contact && res.data.contact.name) || "WhatsApp customer", phone: "+" + res.data.contact.wa_id, source: "WHATSAPP", status: "NEW", notes: "Imported from WhatsApp chat export" });
    state.activeConvo = res.data.conversationId;
    close();
    toast(`Chat imported — ${res.data.added} messages added` + (res.data.duplicates ? `, ${res.data.duplicates} already there` : ""));
    render();
  });
}

// Export the open conversation. TXT uses WhatsApp's own layout (can be re-imported); CSV opens in Excel.
function openExportChat(active){
  if(!active || !active._backendId){ toast("Open a live WhatsApp conversation to export it."); return; }
  const bg = $("#modalBg");
  bg.innerHTML = `
    <div class="modal">
      <div class="modal-head"><h3>Export Chat — ${waEsc(active.name)}</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <p class="muted" style="font-size:12.5px;">Downloads the full conversation with original message text and times.</p>
        <div class="btn-row" style="flex-wrap:wrap;">
          <button class="btn btn-gold" id="exTxt">⇧ WhatsApp .txt (can be imported again)</button>
          <button class="btn" id="exCsv">⇧ CSV (Excel)</button>
        </div>
      </div>
    </div>`;
  bg.classList.add("open");
  const close = ()=> bg.classList.remove("open");
  $("#modalClose").addEventListener("click", close);
  const dl = (fmt)=>{
    const a = document.createElement("a");
    a.href = Backend.exportChatUrl(active._backendId, fmt); a.download = "";
    document.body.appendChild(a); a.click(); a.remove();
    toast("Exporting chat with " + active.name + "…"); close();
  };
  $("#exTxt").addEventListener("click", ()=> dl("txt"));
  $("#exCsv").addEventListener("click", ()=> dl("csv"));
}

/* ---------------- WhatsApp ---------------- */
function renderWhatsApp(){
  const wrap = el(`<div class="view active"></div>`);
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const convos = backendConnected ? Backend.getConversations() : Store.data.whatsapp;
  if(backendConnected && convos.length === 0){
    wrap.innerHTML = `
      <div class="page-head"><div><h2>WhatsApp</h2><div class="page-sub">${Backend.pageStatus()} · no conversations yet</div></div>
        <div class="btn-row"><button class="btn" id="waConnectBtn">⚙ Connect WhatsApp</button><button class="btn" id="waImportChat">⇩ Import Chat</button><button class="btn btn-gold" id="waNewContact">+ Add Customer</button></div></div>
      <div class="empty" style="padding:40px;text-align:center;">
        <b>No conversations yet</b>
        <p class="muted" style="margin-top:6px;">The database is reachable and no WhatsApp conversation is saved yet. A conversation appears here only after a real webhook message or an imported chat. The number is not connected until Meta or a completed QR pairing confirms it.</p>
      </div>`;
    $("#waNewContact", wrap).addEventListener("click", openAddCustomer);
    $("#waConnectBtn", wrap).addEventListener("click", openConnectWhatsApp);
    $("#waImportChat", wrap).addEventListener("click", openImportChat);
    return wrap;
  }
  if(!state.activeConvo) state.activeConvo = convos[0]?.leadId;
  const active = convos.find(c=>c.leadId === state.activeConvo) || convos[0];
  const activeLead = Store.data.leads.find(l=>l.id === active.leadId);
  const lastOf = (c)=> c.messages.length ? c.messages[c.messages.length-1] : null;
  // Remember typing focus + scroll position so live updates never disturb the chat.
  const prevInput = document.getElementById("waInput");
  const hadFocus = !!prevInput && document.activeElement === prevInput;
  const prevCaret = prevInput ? prevInput.selectionStart : null;
  const prevMsgs = document.getElementById("waMsgs");
  const sameChat = !!prevMsgs && state.waLastChat === active.leadId;
  const wasAtBottom = !prevMsgs || prevMsgs.scrollHeight - prevMsgs.scrollTop - prevMsgs.clientHeight < 60;
  const prevTop = prevMsgs ? prevMsgs.scrollTop : 0;
  state.waLastChat = active.leadId;

  wrap.innerHTML = `
    <div class="page-head"><div><h2>WhatsApp</h2><div class="page-sub">${backendConnected ? Backend.pageStatus() : "Mock provider — MockWhatsAppProvider active"}</div></div>
      <div class="btn-row"><button class="btn" id="waConnectBtn">⚙ Connect WhatsApp</button>${backendConnected ? `<button class="btn" id="waImportChat">⇩ Import Chat</button><button class="btn" id="waExportChat">⇧ Export Chat</button><button class="btn btn-gold" id="waAddCustomer">+ Add Customer</button>` : ""}</div></div>
    <div class="wa-layout">
      <div class="wa-col">
        <div style="padding:12px 14px;border-bottom:1px solid var(--border);"><div class="search"><input placeholder="Search conversations…" id="waSearch"></div></div>
        <div style="overflow-y:auto;flex:1;" id="waList">
          ${convos.map(c=>`
            <div class="wa-list-item ${c.leadId===active.leadId?'active':''}" data-id="${c.leadId}" data-q="${waEsc((c.name+" "+c.phone+" "+(lastOf(c)?lastOf(c).text:"")).toLowerCase())}">
              <div class="wa-avatar">${waEsc(c.name[0])}</div>
              <div style="flex:1;min-width:0;">
                <div style="display:flex;justify-content:space-between;"><b style="font-size:13px;">${waEsc(c.name)}</b><span class="muted" style="font-size:10.5px;">${lastOf(c)?timeAgo(lastOf(c).time):''}</span></div>
                <div class="muted" style="font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${lastOf(c)?waEsc(lastOf(c).text):'No messages yet'}</div>
              </div>
              ${c.unread?`<span class="badge b-new">${c.unread}</span>`:''}
            </div>`).join("")}
          <div class="empty" id="waNoMatch" style="display:none;padding:24px 14px;"><b>No chats found</b></div>
        </div>
      </div>
      <div class="wa-col">
        <div style="padding:12px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:10px;">
          <div class="wa-avatar">${waEsc(active.name[0])}</div>
          <div style="flex:1;"><b>${waEsc(active.name)}</b><div class="muted" style="font-size:11.5px;">${waEsc(active.phone)}${active.shop && active.shop!=="—" ? " · "+waEsc(active.shop) : ""}</div></div>
          <div class="wa-call-btns">
            <button id="waVoiceCallBtn" title="Voice call">☎</button>
            <button id="waVideoCallBtn" title="Video call">🎥</button>
          </div>
          <span class="badge ${active.callPermissionGranted ? 'b-active' : 'b-followup'}" style="margin-left:4px;">${active.callPermissionGranted ? 'Call permission: Granted' : 'Call permission: Not granted'}</span>
        </div>
        <div class="wa-msgs" id="waMsgs">
          ${active.messages.length ? active.messages.map(m=>`<div class="msg ${m.from==='customer'?'in':'out'}">${waEsc(m.text).replace(/\n/g,"<br>")}<div class="msg-time">${fmtDateTime(m.time)} ${m.from==='business'?'· '+waStatus(m.status, m.error):''}</div></div>`).join("") : `<div class="empty"><b>No messages yet</b>Type a message below to start the chat.</div>`}
        </div>
        <div class="wa-input">
          <input id="waInput" placeholder="Type a message…">
          ${backendConnected ? `<label class="wa-auto" title="When a customer asks a question on WhatsApp, AI answers and sends the reply automatically."><input type="checkbox" id="waAutoAi"> Auto reply</label>` : ""}
          <button class="btn btn-sm" id="waAiReply">AI Reply</button>
          <button class="btn btn-gold btn-sm" id="waSend">Send</button>
        </div>
      </div>
      <div class="wa-col">
        <div style="padding:14px;overflow-y:auto;">
          <div class="card-title">Customer Info</div>
          <div class="kv">
            <span class="k">Name</span><span>${waEsc(active.name)}</span>
            <span class="k">Shop</span><span>${waEsc(active.shop)}</span>
            <span class="k">Phone</span><span>${waEsc(active.phone)}</span>
            <span class="k">Source</span><span>${(activeLead?activeLead.source:'META_ADS').replace('_',' ')}</span>
            <span class="k">Campaign</span><span>September Offer</span>
            <span class="k">Interested</span><span>Diamond Rings</span>
            <span class="k">Status</span><span>${activeLead?activeLead.status.replace('_',' '):'NEW'}</span>
            <span class="k">Assigned</span><span>${activeLead?activeLead.assignedTo:'Priya'}</span>
          </div>
          <div style="margin-top:14px;"><span class="badge b-qualified">Retail</span> <span class="badge b-new">Jewellery</span></div>
          <div class="btn-row" style="margin-top:16px;flex-wrap:wrap;">
            <button class="btn btn-sm" id="waLeadDetails">Open Lead</button>
            <button class="btn btn-sm" id="waAddNote">+ Note</button>
            <button class="btn btn-sm" id="waFollowUp">+ Follow-up</button>
          </div>
        </div>
      </div>
    </div>
  `;

  $("#waConnectBtn", wrap).addEventListener("click", openConnectWhatsApp);
  const addBtn = $("#waAddCustomer", wrap); if(addBtn) addBtn.addEventListener("click", openAddCustomer);
  const impBtn = $("#waImportChat", wrap); if(impBtn) impBtn.addEventListener("click", openImportChat);
  const expBtn = $("#waExportChat", wrap); if(expBtn) expBtn.addEventListener("click", ()=> openExportChat(active));
  $all(".wa-list-item", wrap).forEach(item=>{
    item.addEventListener("click", ()=>{
      state.activeConvo = item.dataset.id;
      const picked = convos.find(c=>c.leadId === item.dataset.id);
      if(picked){ picked.unread = 0; if(backendConnected && picked._backendId) Backend.markRead(picked._backendId); }
      Store.save(); render();
    });
  });
  // Search the chat list by name, number or last message.
  const waSearchEl = $("#waSearch", wrap);
  waSearchEl.value = state.waSearch || "";
  const applyWaFilter = ()=>{
    const q = (state.waSearch || "").trim().toLowerCase(); let shown = 0;
    $all(".wa-list-item", wrap).forEach(it=>{ const ok = !q || (it.dataset.q || "").includes(q); it.style.display = ok ? "" : "none"; if(ok) shown++; });
    $("#waNoMatch", wrap).style.display = shown ? "none" : "";
  };
  waSearchEl.addEventListener("input", ()=>{ state.waSearch = waSearchEl.value; applyWaFilter(); });
  applyWaFilter();
  setTimeout(()=>{ const a = document.querySelector(".wa-list-item.active"); if(a) a.scrollIntoView({block:"nearest"}); }, 0);
  $("#waLeadDetails", wrap).addEventListener("click", ()=> navigate("leadDetail", {leadDetailId: active.leadId}));
  $("#waAddNote", wrap).addEventListener("click", ()=> toast("Note added to " + active.name));
  $("#waFollowUp", wrap).addEventListener("click", ()=>{
    if(activeLead){ activeLead.nextFollowUp = daysAhead(2); Store.save(); }
    toast("Follow-up scheduled for " + active.name);
  });
  $("#waVoiceCallBtn", wrap).addEventListener("click", async ()=>{
    if(!(backendConnected && active._backendId)){
      toast("The backend is not connected. No WhatsApp call was placed.");
      return;
    }
    const ready = await Backend.callReadiness(active._backendId);
    const decision = window.WaCall ? WaCall.decideCallClick(ready.ok ? ready.data : { blocker: ready.error }) : { action: "stop", message: ready.error || "No WhatsApp call was placed." };
    if(decision.action === "permission"){ requestCallPermission(active); return; }
    if(decision.action !== "offer"){ toast(decision.message); return; }
    let pc = null, stream = null;
    try {
      pc = new RTCPeerConnection();
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track)=> pc.addTrack(track, stream));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
    } catch (e) {
      if(stream) stream.getTracks().forEach((track)=> track.stop());
      if(pc) pc.close();
      toast("The browser did not create an audio offer. No WhatsApp call was placed.");
      return;
    }
    const res = await Backend.makeCall(active._backendId, "voice", pc.localDescription && pc.localDescription.sdp);
    if(!res.ok){
      stream.getTracks().forEach((track)=> track.stop());
      pc.close();
      toast(res.error || "Meta did not start the call. Nothing is ringing.");
      return;
    }
    startCall(active, "voice", { backendCallId: res.data && res.data.id, live: true, pc: pc, stream: stream });
  });
  $("#waVideoCallBtn", wrap).addEventListener("click", async ()=>{
    if(backendConnected && active._backendId){
      // Native WhatsApp video calling isn't generally available — the real
      // backend sends an actual WhatsApp message with a meeting link
      // instead of a live call. Report exactly that, don't animate a fake
      // video call over it.
      const res = await Backend.makeCall(active._backendId, "video_fallback");
      if(!res.ok){ toast("Backend: " + (res.error || "Could not send video meeting link")); return; }
      toast("Real WhatsApp message sent with a meeting link (native video calling isn't available on the Business Platform yet)");
      render();
      return;
    }
    startCall(active, "video");
  });

  const msgsEl = $("#waMsgs", wrap), inputEl = $("#waInput", wrap), sendBtn = $("#waSend", wrap), aiBtn = $("#waAiReply", wrap);
  // Keep the typed (unsent) text per customer, and the scroll position when only a status changed.
  state.waDraft = state.waDraft || {};
  inputEl.value = state.waDraft[active.leadId] || "";
  inputEl.addEventListener("input", ()=>{ state.waDraft[active.leadId] = inputEl.value; });
  setTimeout(()=>{
    if(sameChat && !wasAtBottom) msgsEl.scrollTop = prevTop; else msgsEl.scrollTop = msgsEl.scrollHeight;
    if(hadFocus){ inputEl.focus(); if(prevCaret != null) { try{ inputEl.setSelectionRange(prevCaret, prevCaret); }catch(e){} } }
  }, 0);

  const setBusy = (busy)=>{
    sendBtn.disabled = busy || waDrafting; aiBtn.disabled = busy || waDrafting;
    sendBtn.textContent = busy ? "Sending…" : "Send";
    aiBtn.textContent = waDrafting ? "Drafting…" : "AI Reply";
  };
  if(waSending || waDrafting) setBusy(waSending);

  // Sends through the backend and reports exactly what happened. The message appears in the chat
  // straight away (as SENDING); nothing is shown as sent/delivered/read until the server/provider confirms it.
  async function sendThroughBackend(text){
    waSending = true;
    state.waDraft[active.leadId] = ""; // the box is cleared at once; on a network failure the text is put back
    const res = await Backend.sendMessage(active._backendId, text).catch(()=>({ ok:false, status:0, error:"Could not reach the backend" }));
    waSending = false;
    if(res.ok){
      toast(res.data && res.data.status === "DEMO"
        ? "Demo mode — message saved, NOT sent to WhatsApp"
        : "Sent to WhatsApp — delivery will update when WhatsApp confirms it");
    } else {
      if(res.status === 0 && !state.waDraft[active.leadId]) state.waDraft[active.leadId] = text; // never reached the server: keep the text
      toast("Message not sent: " + (res.error || "unknown error"));
    }
    render();
    setTimeout(()=>{ const i = $("#waInput"); if(i) i.focus(); }, 0);
    return res.ok;
  }

  sendBtn.addEventListener("click", async ()=>{
    const text = inputEl.value.trim();
    if(!text || waSending || waDrafting) return;

    if(backendConnected && active._backendId){
      await sendThroughBackend(text);
      return;
    }

    // Offline/local demo mode: stored locally only — nothing is sent anywhere,
    // so it is never shown as sent, delivered or read.
    state.waDraft[active.leadId] = "";
    active.messages.push({ id:"MSG-"+Date.now(), from:"business", text, time:new Date().toISOString(), status:"DEMO" });
    Store.save();
    toast("Demo mode — message saved locally, NOT sent to WhatsApp");
    render();
  });
  inputEl.addEventListener("keydown", (e)=>{ if(e.key==="Enter" && !e.shiftKey){ e.preventDefault(); sendBtn.click(); } });

  // AI Reply only writes a DRAFT into the message box. The person edits it and presses Send themselves.
  aiBtn.addEventListener("click", async ()=>{
    if(waSending || waDrafting) return;
    const typed = inputEl.value;
    if(typed.trim() && !window.confirm("Replace the text in the message box with an AI draft?")) return;
    const focusBox = ()=> setTimeout(()=>{ const i = $("#waInput"); if(i){ i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 0);

    if(backendConnected && active._backendId){
      waDrafting = true; setBusy(false);
      const res = await Backend.aiReply(active._backendId).catch(()=>({ ok:false, error:"Could not reach the backend" }));
      waDrafting = false;
      if(res.ok && res.data && res.data.reply){
        if((state.waDraft[active.leadId] || "") !== typed){
          toast("AI draft is ready, but you kept typing — click AI Reply again to replace your text");
        } else {
          state.waDraft[active.leadId] = res.data.reply;
          inputEl.value = res.data.reply;
          state.waDraft[active.leadId] = "";
          toast("AI reply generated — sending to the selected customer…");
          await sendThroughBackend(res.data.reply);
          return;
        }
      } else {
        toast("AI Reply: " + (res.error || "could not generate a reply"));
      }
      render(); focusBox();
      return;
    }

    // Offline demo mode: a canned reply from the local demo bank — still only a draft, never sent.
    state.waDraft[active.leadId] = AI_REPLY_BANK[Math.floor(Math.random()*AI_REPLY_BANK.length)];
    toast("Demo AI draft added to the message box — NOT sent");
    render(); focusBox();
  });

  const autoBox = $("#waAutoAi", wrap);
  if(autoBox){
    autoBox.checked = waAutoAiOn();
    autoBox.addEventListener("change", async ()=>{
      await waSetAutoAi(autoBox.checked);
      toast(autoBox.checked ? "Auto reply ON — AI will answer customer WhatsApp questions" : "Auto reply OFF");
      if(autoBox.checked) setTimeout(()=>waAutoDraft(active), 0);
    });
    if(autoBox.checked) setTimeout(()=>waAutoDraft(active), 0);
  }
  return wrap;
}

/* ---------------- Call Permission (WhatsApp cannot cold-call — permission must be requested first) ---------------- */
function requestCallPermission(convo){
  const bg = $("#modalBg");
  bg.innerHTML = `
    <div class="modal">
      <div class="modal-head"><h3>Request Call Permission</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <p style="font-size:13px;">WhatsApp doesn't allow businesses to cold-call customers. A permission request is sent in-chat first, and the customer must accept it before a call can be placed.</p>
        <div class="card" style="background:var(--panel-2);padding:12px;">
          <b style="font-size:13px;">${convo.name}</b>
          <p class="muted" style="font-size:12px;margin-top:4px;">"AIJewel would like to call you to help with your enquiry. Allow this call?"</p>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn" id="modalCancel">Cancel</button>
        <button class="btn btn-gold" id="modalSend">Send Permission Request</button>
      </div>
    </div>`;
  bg.classList.add("open");
  const close = ()=> bg.classList.remove("open");
  $("#modalClose").addEventListener("click", close);
  $("#modalCancel").addEventListener("click", close);
  $("#modalSend").addEventListener("click", async ()=>{
    close();
    if(!(typeof Backend !== "undefined" && Backend.isOnline() && convo._backendId)){
      toast("The backend is not connected. No permission request was sent.");
      return;
    }
    const res = await Backend.requestCallPermission(convo._backendId);
    toast(res.ok ? ((res.data && res.data.message) || "Meta accepted the permission request. The customer has not granted it yet.") : (res.error || "Meta did not accept the permission request."));
  });
}

/* ---------------- Calls Engine (voice = real signaling flow, video = labeled mockup) ---------------- */
function logCallRecord(convo, type, direction, status, duration){
  const rec = {
    id:"CALL-"+Date.now(), leadId: convo.leadId, customer: convo.name,
    employee:"Priya", date: new Date().toISOString(), duration: duration||0,
    type: type === "voice" ? "Manual" : "Video",
    status, outcome: status === "Completed" ? "Interested" : "No Answer",
    hasRecording: status === "Completed",
    callDirection: direction, hasTranscript: status === "Completed",
  };
  Store.data.calls.unshift(rec);
  Store.save();
  Store.logAction("Priya", (direction==="incoming"?"Incoming":"Outgoing")+" "+(type==="voice"?"Voice":"Video")+" Call", "Lead", convo.leadId);
  return rec;
}

function startCall(convo, type, opts={}){
  const bg = $("#callOverlay");
  const isVideo = type === "video";
  let seconds = 0, timerHandle = null, ended = false;

  function draw(statusLabel, extra=""){
    bg.innerHTML = `
      <div class="call-badge-top">${isVideo ? "AIJewel Video (WebRTC) — not native WhatsApp video" : "AIJewel Voice Call · WhatsApp Business Calling API"}</div>
      ${isVideo ? `
        <div class="video-frame">
          <span class="muted" style="font-size:12px;">${statusLabel === "Connected" ? "Customer camera feed" : "Waiting for video…"}</span>
          <div class="self-view">Your camera</div>
        </div>` : `<div class="call-avatar-big">${convo.name[0]}</div>`}
      <div class="call-name">${convo.name}</div>
      <div class="call-sub">${convo.phone}</div>
      <div class="call-status">${statusLabel}</div>
      <div class="call-timer" id="callTimer">${statusLabel==="Connected" ? fmtTimer(seconds) : ""}</div>
      <div class="call-controls">
        <div class="call-btn" id="cMute">🔇</div>
        <div class="call-btn" id="cSpeaker">🔊</div>
        ${!isVideo ? `<div class="call-btn" id="cKeypad">⌨</div>` : `<div class="call-btn" id="cCam">📷</div>`}
        <div class="call-btn end" id="cEnd">✕</div>
      </div>
      <div class="call-note">${extra}</div>
    `;
    $("#cEnd").addEventListener("click", endCall);
    $("#cMute").addEventListener("click", (e)=> e.currentTarget.classList.toggle("active"));
    $("#cSpeaker").addEventListener("click", (e)=> e.currentTarget.classList.toggle("active"));
  }

  function fmtTimer(s){ return String(Math.floor(s/60)).padStart(2,'0')+":"+String(s%60).padStart(2,'0'); }

  let watch = null;
  function endCall(status, fromWebhook){
    if(ended) return; ended = true;
    clearInterval(timerHandle);
    clearInterval(watch);
    if(opts.stream) opts.stream.getTracks().forEach((track)=> track.stop());
    if(opts.pc) opts.pc.close();
    bg.classList.remove("open");
    const finalStatus = status || (seconds > 0 ? "Completed" : "Missed");
    if(!fromWebhook && opts.backendCallId && typeof Backend !== "undefined" && Backend.isOnline()){
      Backend.reportCallStatus(opts.backendCallId, finalStatus === "Completed" ? "ENDED" : "FAILED", seconds);
    } else if(!opts.backendCallId) {
      logCallRecord(convo, type, "outgoing", finalStatus, seconds);
    }
    toast(`Call ended — ${finalStatus}${seconds?` (${fmtTimer(seconds)})`:''}`);
    if(state.view === "calls") render();
  }

  bg.classList.add("open");
  if(opts.live){
    draw("Waiting for WhatsApp", "Meta has a call id. This call is not ringing or connected until a WhatsApp webhook says so.");
    const audio = document.createElement("audio");
    audio.autoplay = true;
    if(opts.pc) opts.pc.ontrack = (ev)=>{ if(ev.streams && ev.streams[0]) audio.srcObject = ev.streams[0]; };
    watch = setInterval(async ()=>{
      if(ended || !opts.backendCallId) return;
      const row = await Backend.getCall(opts.backendCallId);
      if(!row.ok || !row.data) return;
      if(row.data.sdpAnswer && opts.pc && opts.pc.signalingState === "have-local-offer"){
        try { await opts.pc.setRemoteDescription({ type: "answer", sdp: row.data.sdpAnswer }); } catch (e) {}
      }
      if(row.data.status === "RINGING") draw("Ringing", "WhatsApp reported ringing. The customer has not answered.");
      if(row.data.status === "CONNECTED" && !timerHandle){
        draw("Connected", "WhatsApp reported the call as accepted.");
        timerHandle = setInterval(()=>{ seconds++; const t = $("#callTimer"); if(t) t.textContent = fmtTimer(seconds); }, 1000);
      }
      if(row.data.status === "ENDED" || row.data.status === "FAILED" || row.data.status === "REJECTED"){
        endCall(row.data.status === "ENDED" ? "Completed" : "Missed", true);
      }
    }, 2000);
    return;
  }
  draw("Calling…", isVideo
    ? "Video calling isn't yet generally available on the WhatsApp Business Platform. This screen simulates a WebRTC-based fallback call, not a real WhatsApp video call."
    : "This screen is not a WhatsApp call.");

  setTimeout(()=>{
    if(ended) return;
    draw("Ringing…", isVideo ? "Waiting for camera/mic permission and connection…" : "This is not a WhatsApp call.");
    setTimeout(()=>{
      if(ended) return;
      draw("Connected");
      timerHandle = setInterval(()=>{
        seconds++;
        const t = $("#callTimer");
        if(t) t.textContent = fmtTimer(seconds);
      }, 1000);
    }, 1400);
  }, 1000);
}

function simulateIncomingCall(){
  const convos = Store.data.whatsapp;
  const convo = convos[Math.floor(Math.random()*convos.length)];
  const banner = $("#incomingBanner");
  banner.innerHTML = `
    <div class="wa-avatar">${convo.name[0]}</div>
    <div style="flex:1;"><b>Incoming call</b><div class="muted" style="font-size:12px;">${convo.name} · ${convo.phone}</div></div>
    <button class="btn btn-sm btn-gold" id="incAccept">Accept</button>
    <button class="btn btn-sm" id="incDecline">Decline</button>
  `;
  banner.classList.add("open");
  const timeout = setTimeout(()=>{
    banner.classList.remove("open");
    logCallRecord(convo, "voice", "incoming", "Missed", 0);
    toast(`Missed call from ${convo.name}`);
    if(state.view === "calls") render();
  }, 6000);
  $("#incAccept").addEventListener("click", ()=>{
    clearTimeout(timeout); banner.classList.remove("open");
    startCall(convo, "voice", {incoming:true});
  });
  $("#incDecline").addEventListener("click", ()=>{
    clearTimeout(timeout); banner.classList.remove("open");
    logCallRecord(convo, "voice", "incoming", "Missed", 0);
    toast(`Call declined — ${convo.name}`);
    if(state.view === "calls") render();
  });
}

/* ---------------- Campaigns ---------------- */
function renderCampaigns(){
  const wrap = el(`<div class="view active"></div>`);
  const camps = Store.data.campaigns;
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Campaigns</h2><div class="page-sub">WhatsApp, Meta Ads &amp; Instagram — mock providers</div></div>
      <button class="btn btn-gold" id="btnNewCampaign">+ Create Campaign</button></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Campaign</th><th>Channel</th><th>Audience</th><th>Status</th><th>Scheduled</th><th>Leads</th><th>Sent</th><th>Responses</th></tr></thead>
      <tbody>${camps.map(c=>`<tr data-id="${c.id}">
        <td><b>${c.name}</b></td><td>${c.channel}</td><td>${c.audience}</td>
        <td><span class="badge ${statusBadgeClass(c.status)}">${c.status}</span></td>
        <td class="muted">${fmtDate(c.scheduled)}</td><td>${c.leads}</td><td>${c.sent}</td><td>${c.responses}</td>
      </tr>`).join("")}</tbody>
    </table></div>
  `;
  $("#btnNewCampaign", wrap).addEventListener("click", openCampaignWizard);
  return wrap;
}

function openCampaignWizard(){
  const bg = $("#modalBg");
  let step = 0;
  const steps = ["Details","Audience","Content","Personalization","Schedule"];
  const form = { name:"", channel:"WhatsApp", audience:"All Leads", content:"Hi {{customer_name}}, we have a special offer for {{shop_name}} in {{location}}. Book a demo today!" };
  function draw(){
    bg.innerHTML = `
      <div class="modal" style="width:560px;">
        <div class="modal-head"><h3>Create Campaign</h3><span class="close-x" id="modalClose">✕</span></div>
        <div style="display:flex;gap:4px;padding:0 18px;">
          ${steps.map((s,i)=>`<span style="font-size:11px;font-weight:700;padding:6px 10px;border-radius:6px;background:${i===step?'var(--gold-soft)':'transparent'};color:${i===step?'var(--gold)':'var(--muted)'};">${i+1}. ${s}</span>`).join("")}
        </div>
        <div class="modal-body">
          ${step===0?`
            <div class="field"><label>Campaign Name</label><input id="wName" value="${form.name}" placeholder="September AIJewel Campaign"></div>
            <div class="field"><label>Channel</label><select id="wChannel"><option ${form.channel==='WhatsApp'?'selected':''}>WhatsApp</option><option ${form.channel==='Meta Ads'?'selected':''}>Meta Ads</option><option ${form.channel==='Instagram'?'selected':''}>Instagram</option></select></div>
          `:''}
          ${step===1?`<div class="field"><label>Audience</label><select id="wAudience"><option>All Leads</option><option>Customers</option><option>Custom Segment</option></select></div>`:''}
          ${step===2?`<div class="field"><label>Message Template</label><textarea id="wContent" rows="4">${form.content}</textarea></div>`:''}
          ${step===3?`<div><p class="muted" style="font-size:12.5px;margin-bottom:10px;">Preview for a sample customer:</p><div class="card" style="background:var(--panel-2);"><b>Kumar Jewellery</b><p style="margin-top:6px;font-size:13px;">${form.content.replace('{{customer_name}}','Kumar').replace('{{shop_name}}','Kumar Jewellery').replace('{{location}}','Coimbatore')}</p></div></div>`:''}
          ${step===4?`<div class="field"><label>Schedule Date</label><input type="date" id="wDate" value="${new Date().toISOString().slice(0,10)}"></div><p class="muted" style="font-size:12.5px;">Workflow: DRAFT → REVIEW → APPROVED → SCHEDULED → SENT → REPORT</p>`:''}
        </div>
        <div class="modal-foot">
          <button class="btn" id="wBack">${step===0?'Cancel':'Back'}</button>
          <button class="btn btn-gold" id="wNext">${step===steps.length-1?'Schedule Campaign':'Next'}</button>
        </div>
      </div>`;
    $("#modalClose").addEventListener("click", ()=> bg.classList.remove("open"));
    $("#wBack").addEventListener("click", ()=>{ if(step===0){ bg.classList.remove("open"); } else { step--; draw(); } });
    $("#wNext").addEventListener("click", ()=>{
      if(step===0){ form.name = $("#wName").value.trim() || "Untitled Campaign"; form.channel = $("#wChannel").value; }
      if(step===1){ form.audience = $("#wAudience").value; }
      if(step===2){ form.content = $("#wContent").value; }
      if(step < steps.length-1){ step++; draw(); return; }
      Store.data.campaigns.unshift({ id:"CMP-"+Date.now(), name:form.name, channel:form.channel, audience:form.audience, status:"SCHEDULED", scheduled:new Date().toISOString(), leads: Store.data.leads.length, sent:0, responses:0, spend:0, ctr:null });
      Store.save();
      Store.logAction("Admin","Campaign Creation","Campaign",form.name);
      bg.classList.remove("open");
      toast(`Campaign "${form.name}" scheduled`);
      render();
    });
  }
  bg.classList.add("open");
  draw();
}

/* ---------------- Calendar ---------------- */
function renderCalendar(){
  const wrap = el(`<div class="view active"></div>`);
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const meetings = backendConnected ? Backend.getEvents() : Store.data.meetings;
  const now = new Date();
  const monthDays = new Date(now.getFullYear(), now.getMonth()+1, 0).getDate();
  const firstDow = new Date(now.getFullYear(), now.getMonth(), 1).getDay();
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Calendar</h2><div class="page-sub">${backendConnected ? "Connected — live backend (real meetings)" : "MockCalendarProvider — simulated availability"}</div></div>
      <button class="btn btn-gold" id="btnMeeting">+ Create Meeting</button></div>
    <div class="grid" style="grid-template-columns:1.4fr 1fr;">
      <div class="card">
        <div class="card-title">${now.toLocaleString('default',{month:'long', year:'numeric'})}</div>
        <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;font-size:11px;color:var(--muted);text-align:center;margin-bottom:6px;">
          ${["Su","Mo","Tu","We","Th","Fr","Sa"].map(d=>`<div>${d}</div>`).join("")}
        </div>
        <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px;">
          ${Array.from({length:firstDow}).map(()=>`<div></div>`).join("")}
          ${Array.from({length:monthDays},(_,i)=>i+1).map(d=>{
            const isToday = d===now.getDate();
            const hasMeeting = meetings.some(m=> new Date(m.date).getDate()===d && new Date(m.date).getMonth()===now.getMonth());
            return `<div style="aspect-ratio:1;display:flex;align-items:center;justify-content:center;border-radius:6px;font-size:12px;background:${isToday?'var(--gold)':'var(--panel-2)'};color:${isToday?'#1a1300':'var(--text)'};position:relative;">${d}${hasMeeting?'<span style="position:absolute;bottom:4px;width:4px;height:4px;border-radius:50%;background:var(--emerald);"></span>':''}</div>`;
          }).join("")}
        </div>
      </div>
      <div class="card">
        <div class="card-title">Upcoming Meetings</div>
        ${meetings.length ? meetings.map(m=>`
          <div style="padding:10px 0;border-bottom:1px solid var(--border);">
            <div style="display:flex;justify-content:space-between;"><b style="font-size:13px;">${m.time}</b><span class="badge ${statusBadgeClass(m.status)}">${m.status}</span></div>
            <div class="muted" style="font-size:12px;">${m.customer} · ${m.type} · ${fmtDate(m.date)}</div>
          </div>`).join("") : `<div class="empty"><b>No meetings yet</b></div>`}
      </div>
    </div>
  `;
  $("#btnMeeting", wrap).addEventListener("click", ()=> openCreateMeetingModal(backendConnected));
  return wrap;
}

function openCreateMeetingModal(backendConnected){
  const leadsList = backendConnected ? Backend.getLeads() : Store.data.leads;
  const bg = $("#modalBg");
  bg.innerHTML = `
    <div class="modal">
      <div class="modal-head"><h3>Create Meeting</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <div class="field"><label>Lead / Customer</label>
          <select id="mLead">${leadsList.length ? leadsList.map(l=>`<option value="${l.id}">${l.name} — ${l.shop}</option>`).join("") : `<option value="">No leads yet — add one on the Leads page first</option>`}</select>
        </div>
        <div class="field-row">
          <div class="field"><label>Date</label><input type="date" id="mDate" value="${daysAhead(2).slice(0,10)}"></div>
          <div class="field"><label>Time</label><input id="mTime" placeholder="11:00 AM" value="11:00 AM"></div>
        </div>
        <div class="field"><label>Type</label>
          <select id="mType"><option>Store Demo</option><option>Video Call</option><option>Phone Follow-up</option><option>Store Visit</option></select>
        </div>
        <div class="field"><label>Notes</label><textarea id="mNotes" rows="2" placeholder="Optional notes"></textarea></div>
      </div>
      <div class="modal-foot">
        <button class="btn" id="modalCancel">Cancel</button>
        <button class="btn btn-gold" id="modalSave">Create Meeting</button>
      </div>
    </div>`;
  bg.classList.add("open");
  const close = ()=> bg.classList.remove("open");
  $("#modalClose").addEventListener("click", close);
  $("#modalCancel").addEventListener("click", close);
  $("#modalSave").addEventListener("click", async ()=>{
    const leadId = $("#mLead").value;
    const lead = leadsList.find(l=>l.id===leadId);
    if(!lead){ toast("Add a lead first — there's no lead to attach this meeting to"); return; }
    const date = $("#mDate").value ? new Date($("#mDate").value).toISOString() : daysAhead(2);
    const time = $("#mTime").value.trim() || "11:00 AM";
    const type = $("#mType").value;
    const notes = $("#mNotes").value.trim();

    if(backendConnected){
      const res = await Backend.createEvent({
        lead_id: lead._backendId || lead.id, customer_name: lead.name, shop: lead.shop,
        event_date: date, event_time: time, type, notes,
      });
      if(!res.ok){ toast("Backend: " + (res.error || "Could not create meeting")); return; }
      close();
      toast(`Meeting created for ${lead.name}`);
      render();
      return;
    }

    Store.data.meetings.unshift({ id:"MTG-"+Date.now(), leadId:lead.id, customer:lead.name, shop:lead.shop, date, time, type, status:"Open" });
    Store.save();
    Store.notify("Meeting Booked", `${lead.name} — ${fmtDate(date)} ${time}`, "📅", "meeting");
    close();
    toast("Meeting created via MockCalendarProvider");
    render();
  });
}

/* ---------------- Calls ---------------- */
function renderCalls(){
  const wrap = el(`<div class="view active"></div>`);
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const calls = backendConnected ? Backend.getCalls() : Store.data.calls;
  const manual = calls.filter(c=>c.type==="Manual").length;
  const auto = calls.filter(c=>c.type==="Automated").length;
  const answered = calls.filter(c=>c.status==="Completed").length;
  const missed = calls.filter(c=>c.status==="Missed").length;
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Calls</h2><div class="page-sub">${backendConnected ? "Connected — live backend (real call records)" : "Manual, automated &amp; WhatsApp voice/video calls"}</div></div>
      ${backendConnected ? "" : '<button class="btn btn-gold" id="btnSimIncoming">☎ Simulate Incoming Call</button>'}</div>
    <div class="grid grid-4" style="margin-bottom:14px;">
      ${kpi("Total Calls", calls.length, `${manual} manual`, true)}
      ${kpi("Answered", answered, "", true)}
      ${kpi("Missed", missed, "", false)}
      ${kpi("Automated", auto, "voice bot", true)}
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>Customer</th><th>Type</th><th>Direction</th><th>Employee</th><th>Date</th><th>Duration</th><th>Status</th><th>Recording</th><th>Transcript</th></tr></thead>
      <tbody>${calls.map(c=>`<tr>
        <td><b>${c.customer}</b></td><td class="muted">${c.type==="Video"?"🎥 Video":(c.type==="Automated"?"◎ Bot":"☎ Voice")}</td>
        <td class="muted">${c.callDirection === "incoming" ? "Incoming" : "Outgoing"}</td>
        <td>${c.employee}</td><td class="muted">${fmtDate(c.date)}</td>
        <td>${Math.floor(c.duration/60)}:${String(c.duration%60).padStart(2,'0')}</td>
        <td><span class="badge ${statusBadgeClass(c.status)}">${c.status}</span></td>
        <td>${c.hasRecording?`<button class="btn btn-sm" data-play="${c.id}">▶ Play</button>`:'<span class="badge badge-rec" style="opacity:.5;">None</span>'}</td>
        <td>${c.hasTranscript?`<button class="btn btn-sm" data-transcript="${c.id}">📄 View</button>`:'<span class="muted">—</span>'}</td>
      </tr>`).join("")}</tbody>
    </table></div>
  `;
  $all("[data-play]", wrap).forEach(b=> b.addEventListener("click", ()=> toast("Simulated playback — a real deployment streams this via LocalFileStorageProvider/S3 with access-controlled URLs")));
  $all("[data-transcript]", wrap).forEach(b=> b.addEventListener("click", ()=>{
    const bgm = $("#modalBg");
    bgm.innerHTML = `<div class="modal"><div class="modal-head"><h3>Call Transcript</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <p style="font-size:13px;"><b>Customer:</b> Hi, I want diamond ring details.</p>
        <p style="font-size:13px;"><b>Agent:</b> Sure! We have a new bridal diamond collection — would you like a video walkthrough?</p>
        <p style="font-size:13px;"><b>Customer:</b> Yes, please share pricing too.</p>
        <p class="muted" style="font-size:11px;margin-top:10px;">Simulated speech-to-text output — a real deployment would run this through a transcription provider on the stored recording.</p>
      </div><div class="modal-foot"><button class="btn btn-gold" id="modalCancel">Close</button></div></div>`;
    bgm.classList.add("open");
    $("#modalClose").addEventListener("click", ()=>bgm.classList.remove("open"));
    $("#modalCancel").addEventListener("click", ()=>bgm.classList.remove("open"));
  }));
  const simBtn = $("#btnSimIncoming", wrap);
  if(simBtn) simBtn.addEventListener("click", simulateIncomingCall);
  return wrap;
}

/* ---------------- Knowledge Base ---------------- */
function renderKnowledge(){
  const wrap = el(`<div class="view active"></div>`);
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const kb = backendConnected ? Backend.getKB() : Store.data.kb;
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Knowledge Base</h2><div class="page-sub">${backendConnected ? "Connected — live backend (real articles)" : "Grounds AI responses — no invented pricing/product info"}</div></div>
      <button class="btn btn-gold" id="btnKb">+ Add Knowledge</button></div>
    <div class="grid grid-2">
      ${kb.length ? kb.map(k=>`<div class="card">
        <div class="card-title">${k.title} <span class="badge b-active">${k.status}</span></div>
        <div class="muted" style="font-size:11px;margin-bottom:8px;">${k.category||'General'} · updated ${fmtDate(k.updated)}</div>
        <p style="font-size:13px;">${k.content}</p>
      </div>`).join("") : `<div class="empty"><b>No knowledge articles yet</b>Add one to start grounding AI replies.</div>`}
    </div>
  `;
  $("#btnKb", wrap).addEventListener("click", ()=> openAddKnowledgeModal(backendConnected));
  return wrap;
}

function openAddKnowledgeModal(backendConnected){
  const bg = $("#modalBg");
  bg.innerHTML = `
    <div class="modal">
      <div class="modal-head"><h3>Add Knowledge Article</h3><span class="close-x" id="modalClose">✕</span></div>
      <div class="modal-body">
        <div class="field"><label>Title</label><input id="kTitle" placeholder="e.g. Gold Making Charges"></div>
        <div class="field"><label>Category</label><input id="kCategory" placeholder="e.g. Pricing"></div>
        <div class="field"><label>Content</label><textarea id="kContent" rows="4" placeholder="What should the AI know to answer this correctly?"></textarea></div>
      </div>
      <div class="modal-foot">
        <button class="btn" id="modalCancel">Cancel</button>
        <button class="btn btn-gold" id="modalSave">Save Article</button>
      </div>
    </div>`;
  bg.classList.add("open");
  const close = ()=> bg.classList.remove("open");
  $("#modalClose").addEventListener("click", close);
  $("#modalCancel").addEventListener("click", close);
  $("#modalSave").addEventListener("click", async ()=>{
    const title = $("#kTitle").value.trim();
    const category = $("#kCategory").value.trim();
    const content = $("#kContent").value.trim();
    if(!title || !content){ toast("Title and content are required"); return; }

    if(backendConnected){
      const res = await Backend.createArticle({ title, category, content, status: "Published" });
      if(!res.ok){ toast("Backend: " + (res.error || "Could not save article")); return; }
      close();
      toast("Article saved to the database");
      render();
      return;
    }

    Store.data.kb.unshift({ id:"KB-"+Date.now(), title, category: category||"General", content, status:"Published", updated: new Date().toISOString() });
    Store.save();
    close();
    toast("Article added (mock — connect the backend to persist it)");
    render();
  });
}

/* ---------------- Voice Bot ---------------- */
const VB_SCRIPT = [
  {state:"GREETING", bot:"Hello, this is AIJewel. How can I help you today?"},
  {state:"IDENTIFY_CUSTOMER", cust:"Hi, I want to know about your gold jewellery."},
  {state:"UNDERSTAND_REQUIREMENT", bot:"Sure! AIJewel provides 22K and 18K gold jewellery. Are you looking for something specific?"},
  {state:"ANSWER_QUESTION", cust:"Can I get a demo?"},
  {state:"QUALIFY_LEAD", bot:"Yes, we have a special offer for Kumar Jewellery. Book a demo today?"},
  {state:"BOOK_MEETING", cust:"Yes, that works for me."},
  {state:"END_CALL", bot:"Great — I've booked a meeting and a team member will confirm shortly. Thank you for calling AIJewel!"},
];
function renderVoiceBot(){
  const wrap = el(`<div class="view active"></div>`);
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Voice Bot</h2><div class="page-sub">MockVoiceProvider — state machine simulation</div></div>
      <button class="btn btn-gold" id="btnTestCall">▶ Test Voice Call</button></div>
    <div class="grid grid-3">
      ${kpi("Calls Today", 12, "", true)}
      ${kpi("Answered", 9, "", true)}
      ${kpi("Meetings Generated", 3, "", true)}
    </div>
    <div class="card" style="margin-top:14px;">
      <div class="card-title">Simulated Conversation <span class="vb-state" id="vbState">IDLE</span></div>
      <div class="vb-script" id="vbScript"><div class="muted" style="font-size:13px;">Click "Test Voice Call" to run the state machine simulation.</div></div>
    </div>
  `;
  $("#btnTestCall", wrap).addEventListener("click", ()=>{
    const scriptEl = $("#vbScript", wrap);
    const stateEl = $("#vbState", wrap);
    scriptEl.innerHTML = "";
    let i = 0;
    function step(){
      if(i >= VB_SCRIPT.length){ toast("Call completed — recording & transcript saved"); Store.logAction("Voice Bot","Automated Call","Lead","LD-demo"); return; }
      const line = VB_SCRIPT[i];
      stateEl.textContent = line.state;
      const p = el(`<div class="vb-line"><b>${line.bot?'AIJewel Bot':'Customer'}:</b> ${line.bot||line.cust}</div>`);
      scriptEl.appendChild(p);
      scriptEl.scrollTop = scriptEl.scrollHeight;
      i++;
      setTimeout(step, 650);
    }
    step();
  });
  return wrap;
}

/* ---------------- Reports ---------------- */
function renderReports(){
  const wrap = el(`<div class="view active"></div>`);
  const camps = Store.data.campaigns;
  const totalLeads = Store.data.leads.length;
  const converted = Store.data.leads.filter(l=>l.status==="CONVERTED").length;
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Reports</h2><div class="page-sub">Leads · WhatsApp · Campaigns · Calls · Meetings</div></div>
      <button class="btn" id="btnExportReport">⇧ Export CSV</button></div>
    <div class="grid grid-3">
      <div class="card"><div class="card-title">Lead Growth</div>
        <div class="bars">${[40,55,48,70,62,80,95].map((v,i)=>`<div class="bar-wrap"><div class="bar" style="height:${v}px"></div><div class="bar-label">W${i+1}</div></div>`).join("")}</div>
      </div>
      <div class="card"><div class="card-title">Lead Sources</div>
        <div style="display:flex;gap:16px;align-items:center;"><div class="donut"></div>
        <div class="legend">${SOURCES.map((s,i)=>`<div class="legend-item"><span class="legend-dot" style="background:${["var(--emerald)","var(--gold)","var(--blue)","var(--rose)","#3a4666","#8B93A9"][i]}"></span>${s.replace("_"," ")}</div>`).join("")}</div></div>
      </div>
      <div class="card"><div class="card-title">Conversion Rate</div>
        <div class="kpi-value" style="font-size:32px;">${totalLeads? ((converted/totalLeads)*100).toFixed(1):0}%</div>
        <span class="kpi-delta up">${converted} converted of ${totalLeads}</span>
      </div>
    </div>
    <div class="table-wrap" style="margin-top:14px;"><table>
      <thead><tr><th>Campaign</th><th>Spend</th><th>Leads</th><th>Cost/Lead</th><th>CTR</th></tr></thead>
      <tbody>${camps.map(c=>`<tr><td><b>${c.name}</b></td><td>₹${c.spend.toLocaleString()}</td><td>${c.leads}</td><td>₹${c.leads?Math.round(c.spend/Math.max(1,c.leads)):0}</td><td>${c.ctr?c.ctr+'%':'—'}</td></tr>`).join("")}</tbody>
    </table></div>
  `;
  $("#btnExportReport", wrap).addEventListener("click", ()=> toast("Report exported to CSV"));
  return wrap;
}

/* ---------------- Notifications ---------------- */
function renderNotifications(){
  const wrap = el(`<div class="view active"></div>`);
  const notifs = Store.data.notifications;
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Notifications</h2><div class="page-sub">${notifs.length} total</div></div>
      <button class="btn" id="btnMarkRead">Mark All Read</button></div>
    <div class="card">
      ${notifs.map(n=>`<div class="tl-item"><div style="font-size:18px;">${n.icon}</div><div class="tl-content"><b>${n.title}</b><div class="muted" style="font-size:12.5px;">${n.desc}</div><div class="tl-time">${timeAgo(n.time)}</div></div></div>`).join("")}
    </div>
  `;
  $("#btnMarkRead", wrap).addEventListener("click", ()=> toast("All notifications marked as read"));
  return wrap;
}

/* ---------------- Users ---------------- */
function renderUsers(){
  const wrap = el(`<div class="view active"></div>`);
  const live = typeof Backend !== "undefined" && Backend.isOnline();
  const me = window.Auth && Auth.user;
  const canManage = live && me && me.role === "admin";
  const apiUsers = live ? (Backend.getUsers() || []) : [];
  const users = apiUsers.length ? apiUsers.map(u => ({
    name: u.name,
    email: u.email,
    role: u.role,
    status: u.active ? "Active" : "Disabled",
    lastLogin: u.last_login_at || null,
  })) : (live ? [] : Store.data.users);

  wrap.innerHTML = `
    <div class="page-head"><div><h2>Users</h2><div class="page-sub">${live ? (canManage ? "Live accounts from the auth API" : "Signed-in users (admin can manage accounts)") : "Demo mock users — sign in with AUTH_REQUIRED for live accounts"}</div></div>
      ${canManage ? `<button class="btn btn-gold" id="btnAddUser">+ Add User</button>` : ""}</div>
    <div class="table-wrap"><table>
      <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last Login</th></tr></thead>
      <tbody>${users.length ? users.map(u=>`<tr><td><b>${esc(u.name)}</b></td><td class="muted">${esc(u.email)}</td><td>${esc(String(u.role||"").replace(/_/g," "))}</td><td><span class="badge ${u.status==='Active'?'b-active':'b-lost'}">${esc(u.status)}</span></td><td class="muted">${u.lastLogin ? fmtDate(u.lastLogin) : "—"}</td></tr>`).join("") : `<tr><td colspan="5"><div class="empty"><b>${live ? "No users loaded" : "No demo users"}</b></div></td></tr>`}</tbody>
    </table></div>
  `;

  if (live && canManage && !apiUsers.length) {
    Backend.refreshUsers().then(() => { if (state.view === "users") render(); });
  }

  const addBtn = $("#btnAddUser", wrap);
  if (addBtn) addBtn.addEventListener("click", async () => {
    const email = prompt("New user email:");
    if (!email) return;
    const name = prompt("Full name:") || "";
    const password = prompt("Temporary password (10+ chars, letters and numbers):") || "";
    const role = (prompt("Role: admin or agent", "agent") || "agent").toLowerCase() === "admin" ? "admin" : "agent";
    const r = await Backend.createUser({ email, name, password, role });
    if (!r.ok) { toast(r.error || "Could not create user"); return; }
    toast("User created");
    render();
  });
  return wrap;
}

/* ---------------- Audit Log ---------------- */
function renderAudit(){
  const wrap = el(`<div class="view active"></div>`);
  const backendConnected = typeof Backend !== "undefined" && Backend.isOnline();
  const log = backendConnected ? Backend.getAudit() : Store.data.audit;
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Audit Logs</h2><div class="page-sub">${log.length} recorded actions${backendConnected ? ' — live from database' : ''}</div></div></div>
    <div class="table-wrap"><table>
      <thead><tr><th>Date &amp; Time</th><th>User</th><th>Action</th><th>Entity</th><th>Entity ID</th><th>IP Address</th></tr></thead>
      <tbody>${log.length ? log.slice(0,60).map(a=>{
        const user = a.user || a.actor, entity = a.entity || a.entity_type || '-', entityId = a.entityId || a.entity_id || '-', time = a.time || a.created_at, ip = a.ip || '-';
        return `<tr><td class="muted">${fmtDateTime(time)}</td><td>${user}</td><td>${a.action}</td><td>${entity}</td><td class="muted">${entityId}</td><td class="muted">${ip}</td></tr>`;
      }).join("") : `<tr><td colspan="6"><div class="empty"><b>No actions recorded yet</b></div></td></tr>`}</tbody>
    </table></div>
  `;
  return wrap;
}

/* ---------------- Settings ---------------- */
function renderSettings(){
  const wrap = el(`<div class="view active"></div>`);
  // Say what is really connected. Only the WhatsApp row reflects the live backend; the other rows stay demo.
  const live = typeof Backend !== "undefined" && Backend.isOnline();
  const conn = live && Backend.getConnection ? Backend.getConnection() : null;
  const cloud = conn && conn.cloud;
  const waProv = !live ? "MockWhatsAppProvider"
    : conn && conn.mode === "cloud" && cloud && cloud.authenticated === true && cloud.connected === true ? "Meta WhatsApp Cloud API (real, connected)"
    : conn && conn.mode === "qr" && conn.qr && conn.qr.status === "connected" ? "Linked device via QR (real)"
    : "Live backend — WhatsApp number not connected";
  const metaProv = !live ? "MockMetaProvider"
    : cloud && cloud.authenticated === true ? "Token accepted by Meta — number not connected" : "Live backend — Meta token not accepted";
  wrap.innerHTML = `
    <div class="page-head"><div><h2>Settings</h2><div class="page-sub">Provider configuration ${live ? "(live backend connected)" : "(mock mode)"}</div></div></div>
    <div class="grid grid-2">
      <div class="card">
        <div class="card-title">General</div>
        <div class="field"><label>Company Name</label><input value="AIJewel"></div>
        <div class="field" style="margin-top:10px;"><label>Timezone</label><input value="UTC+05:30 Chennai"></div>
      </div>
      <div class="card">
        <div class="card-title">Provider Mode <small>${live ? "LIVE BACKEND" : "DEMO_MODE=true"}</small></div>
        <div class="kv">
          <span class="k">WhatsApp</span><span>${waProv}</span>
          <span class="k">Meta</span><span>${metaProv}</span>
          <span class="k">Voice</span><span>MockVoiceProvider</span>
          <span class="k">Calendar</span><span>MockCalendarProvider</span>
          <span class="k">AI</span><span>MockAIProvider</span>
        </div>
      </div>
    </div>
    <div class="card" style="margin-top:14px;">
      <div class="card-title">Account</div>
      <div class="kv">
        <span class="k">Signed in</span><span>${window.Auth && Auth.user ? esc(Auth.user.email) : "Not signed in"}</span>
        <span class="k">Role</span><span>${window.Auth && Auth.user ? esc(Auth.user.role) : "—"}</span>
        <span class="k">API auth</span><span>${window.Auth && Auth.authRequired ? "Required (JWT)" : "Optional (local demo)"}</span>
      </div>
    </div>
    <div class="card" style="margin-top:14px;">
      <div class="card-title">Demo Data</div>
      <p class="muted" style="font-size:12.5px;margin-bottom:10px;">Reset all demo data back to the original seed (100+ leads, conversations, campaigns, etc).</p>
      <button class="btn" id="btnReset">Reset Demo Data</button>
    </div>
  `;
  $("#btnReset", wrap).addEventListener("click", ()=>{
    if(confirm("Reset all demo data? This clears anything you've added locally.")){
      Store.reset();
      toast("Demo data reset");
      navigate("dashboard");
    }
  });
  return wrap;
}

const RENDERERS = {
  dashboard: renderDashboard, leads: renderLeads, leadDetail: renderLeadDetail,
  customers: renderCustomers, whatsapp: renderWhatsApp, campaigns: renderCampaigns,
  calendar: renderCalendar, calls: renderCalls, knowledge: renderKnowledge,
  voicebot: renderVoiceBot, reports: renderReports, notifications: renderNotifications,
  users: renderUsers, audit: renderAudit, settings: renderSettings,
};

/* ---------------- Init ---------------- */
async function startApp(){
  bindAuthForms();
  renderShell();
  if (window.Auth) await Auth.probe();
  else {
    showAppShell();
    if (typeof Backend !== "undefined") await Backend.init();
    navigate("dashboard");
    return;
  }

  if (Auth.needsLogin()) {
    showAuthGate();
    return;
  }

  // AUTH_REQUIRED=false (local mock) or already signed in / token override.
  showAppShell();
  if (typeof Backend !== "undefined") await Backend.init();
  if (Auth.isAuthenticated() && Auth.user && Auth.user.role === "admin" && Backend.isOnline()) {
    Backend.refreshUsers().catch(() => {});
  }
  navigate("dashboard");
}

startApp().catch((e) => {
  console.error("AIJewel CRM failed to start", e);
  showAppShell();
  navigate("dashboard");
});
