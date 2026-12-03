/* Task Guru card — nawyki, codzienne i listy dla każdego domownika. */
const TM_VERSION = "0.2.3";
const DAYS = [["mon", "Pn"], ["tue", "Wt"], ["wed", "Śr"], ["thu", "Cz"], ["fri", "Pt"], ["sat", "So"], ["sun", "Nd"]];
const ALL_DAYS = DAYS.map(([k]) => k);
const MONTHS = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
const TYPES = [["habit", "Nawyk", "mdi:repeat"], ["daily", "Codzienne", "mdi:calendar-check"], ["todo", "Lista", "mdi:format-list-checks"]];
const DEFAULT_POINTS = { habit: 1, daily: 2, todo: 3 };
const ICONS = [
  "mdi:broom", "mdi:dishwasher", "mdi:washing-machine", "mdi:tshirt-crew", "mdi:trash-can", "mdi:bed",
  "mdi:silverware-fork-knife", "mdi:chef-hat", "mdi:cart", "mdi:dog", "mdi:cat", "mdi:flower",
  "mdi:water", "mdi:cup-water", "mdi:run", "mdi:dumbbell", "mdi:bike", "mdi:walk",
  "mdi:book-open-variant", "mdi:school", "mdi:pencil", "mdi:music", "mdi:piano", "mdi:palette",
  "mdi:toothbrush", "mdi:shower", "mdi:pill", "mdi:sleep", "mdi:cellphone-off", "mdi:candy-off",
  "mdi:cash", "mdi:car", "mdi:tools", "mdi:laptop", "mdi:phone", "mdi:email",
  "mdi:gift", "mdi:heart", "mdi:star", "mdi:home", "mdi:briefcase", "mdi:calendar",
  "mdi:format-list-checks", "mdi:format-list-bulleted", "mdi:clipboard-text", "mdi:repeat", "mdi:calendar-check", "mdi:lightbulb",
];

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name, cls = "") => (name ? `<ha-icon class="${cls}" icon="${esc(name)}"></ha-icon>` : "");
const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fmtDue = (iso) => {
  if (!iso) return "";
  const diff = Math.round((new Date(iso) - new Date(todayIso())) / 86400000);
  if (diff === 0) return "dziś";
  if (diff === 1) return "jutro";
  if (diff === -1) return "wczoraj";
  const [, m, d] = iso.split("-");
  return `${Number(d)} ${MONTHS[Number(m) - 1]}`;
};

class TaskGuruCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._view = "tasks";
    this._open = new Set();
    this._showDone = new Set();
    this._sig = "";
    this._draft = null;
    const root = this.shadowRoot;

    root.addEventListener("click", (e) => {
      if (this._suppressClick) {
        this._suppressClick = false;
        return;
      }
      const el = e.target.closest("[data-a]");
      if (el && !el.disabled) this._action(el.dataset.a, el);
    });
    root.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && e.target.dataset.enter) this._action(e.target.dataset.enter, e.target);
    });
    // przytrzymanie (lub prawy klik) na nawyku = edycja
    root.addEventListener("pointerdown", (e) => {
      const el = e.target.closest("[data-hold]");
      if (!el) return;
      clearTimeout(this._holdT);
      this._holdT = setTimeout(() => {
        this._suppressClick = true;
        this._openTask(el.dataset.e, el.dataset.t);
      }, 550);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach((ev) =>
      root.addEventListener(ev, () => clearTimeout(this._holdT))
    );
    root.addEventListener("contextmenu", (e) => {
      const el = e.target.closest("[data-hold]");
      if (!el) return;
      e.preventDefault();
      this._openTask(el.dataset.e, el.dataset.t);
    });
  }

  setConfig(config) {
    this._config = { title: "Zadania", ...config };
    this._sig = "";
    if (this._hass) this._render();
  }
  static getStubConfig() {
    return {};
  }
  getCardSize() {
    return 12;
  }
  disconnectedCallback() {
    this._closeDialog();
  }

  set hass(hass) {
    this._hass = hass;
    const sig = this._entities()
      .map((e) => {
        const s = hass.states[e];
        const p = s?.attributes.person ? hass.states[s.attributes.person] : null;
        return `${e}:${s?.last_updated}:${p?.attributes.entity_picture}:${p?.attributes.friendly_name}`;
      })
      .join("|");
    if (sig !== this._sig) {
      this._sig = sig;
      this._render();
    }
  }

  _entities() {
    if (this._config?.entities?.length) return this._config.entities;
    if (!this._hass) return [];
    return Object.values(this._hass.states)
      .filter((s) => s.entity_id.startsWith("sensor.") && s.attributes.taskguru_member === true)
      .sort((a, b) => this._name(a).localeCompare(this._name(b), "pl"))
      .map((s) => s.entity_id);
  }

  _person(s) {
    return s?.attributes.person ? this._hass.states[s.attributes.person] : null;
  }
  _name(s) {
    return this._person(s)?.attributes.friendly_name || s?.attributes.member_name || "?";
  }
  _pic(s) {
    return this._person(s)?.attributes.entity_picture || s?.attributes.avatar || "";
  }
  _attrs(eid) {
    return this._hass.states[eid]?.attributes || {};
  }

  // ---------- usługi ----------
  async _call(service, eid, data = {}) {
    try {
      await this._hass.callService("taskguru", service, data, { entity_id: eid });
      return true;
    } catch (err) {
      console.error("Task Guru:", service, data, err);
      const msg = err?.message || err?.error || (typeof err === "object" ? JSON.stringify(err) : String(err));
      if (this._draft) {
        this._draft.error = `Błąd zapisu (${service}): ${msg}`;
        this._renderDialog();
      } else this._toast(msg);
      return false;
    }
  }

  _toast(msg) {
    const roots = [this.shadowRoot, this._dlgRoot].filter(Boolean);
    roots.forEach((r) => {
      const t = r.querySelector(".toast");
      if (!t) return;
      t.textContent = msg;
      t.classList.add("show");
      clearTimeout(t._t);
      t._t = setTimeout(() => t.classList.remove("show"), 3500);
    });
  }

  // ---------- akcje na karcie ----------
  _action(a, el) {
    const { e: eid, t: tid, l: lid } = el.dataset;
    const key = `${eid}:${tid}`;
    switch (a) {
      case "view":
        this._view = el.dataset.v;
        this._render();
        break;
      case "score":
        this._call("score", eid, { task_id: tid });
        break;
      case "open":
        this._openTask(eid, tid);
        break;
      case "new":
        this._newTask(eid, el.dataset.type, lid);
        break;
      case "newlist":
        this._openList(eid, null);
        break;
      case "editlist":
        this._openList(eid, lid);
        break;
      case "expand":
        this._open.has(key) ? this._open.delete(key) : this._open.add(key);
        this._render();
        break;
      case "cl_toggle":
        this._call("checklist_toggle", eid, { task_id: tid, item_id: el.dataset.i });
        break;
      case "showdone": {
        const k = `${eid}:${lid}`;
        this._showDone.has(k) ? this._showDone.delete(k) : this._showDone.add(k);
        this._render();
        break;
      }
      case "clear":
        this._call("clear_completed", eid, { list_id: lid });
        break;
    }
  }

  // ---------- render karty ----------
  _render() {
    if (!this._hass || !this._config) return;
    const ents = this._entities();
    const cols = Number(this._config.columns) || 0;
    const gridStyle = cols ? `style="grid-template-columns: repeat(${cols}, minmax(0, 1fr))"` : "";
    const body = !ents.length
      ? `<div class="empty">Brak osób. Dodaj integrację <b>Task Guru</b> w Ustawienia → Urządzenia i usługi i wybierz osobę.</div>`
      : this._view === "stats"
        ? this._stats(ents, gridStyle)
        : `<div class="grid" ${gridStyle}>${ents.map((e) => this._member(e)).join("")}</div>`;

    this.shadowRoot.innerHTML = `<style>${CARD_STYLE}</style>
      <ha-card>
        <div class="top">
          <div class="title">${esc(this._config.title)}</div>
          <div class="topright">
            <div class="tabs">
              <button class="tab ${this._view === "tasks" ? "on" : ""}" data-a="view" data-v="tasks">Zadania</button>
              <button class="tab ${this._view === "stats" ? "on" : ""}" data-a="view" data-v="stats">Statystyki</button>
            </div>
            ${ents.length ? `<button class="newbtn" data-a="new" data-e="${ents[0]}">${icon("mdi:plus")}Dodaj zadanie</button>` : ""}
          </div>
        </div>
        ${body}
        <div class="toast"></div>
      </ha-card>`;
  }

  _avatar(s, size = "") {
    const pic = this._pic(s);
    const initials = this._name(s)
      .trim()
      .split(/\s+/)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    return pic
      ? `<img class="avatar ${size}" src="${esc(pic)}" alt="">`
      : `<div class="avatar ${size} initials">${esc(initials)}</div>`;
  }

  _member(eid) {
    const s = this._hass.states[eid];
    if (!s) return `<div class="member"><div class="empty">Brak encji ${esc(eid)}</div></div>`;
    const a = s.attributes;
    const sec = a.sections || {};
    const lists = a.lists || [{ id: "main", name: "Lista", icon: "mdi:format-list-checks" }];
    const todos = a.todos || [];

    return `<div class="member">
      <div class="head">
        ${this._avatar(s)}
        <div class="name">${esc(this._name(s))}</div>
        <div class="pts"><b>${s.state}</b><span>pkt</span></div>
      </div>

      ${this._secHead(eid, "habits", sec.habits || { name: "Nawyki", icon: "mdi:repeat" }, "habit")}
      <div class="chips">
        ${(a.habits || []).map((h) => this._habit(eid, h)).join("") || `<div class="none">Brak nawyków</div>`}
      </div>

      ${this._secHead(eid, "dailies", sec.dailies || { name: "Codzienne", icon: "mdi:calendar-check" }, "daily")}
      ${(a.dailies || []).map((d) => this._daily(eid, d)).join("") || `<div class="none">Brak zadań</div>`}

      ${lists
        .map((l) => {
          const items = todos.filter((t) => t.list_id === l.id || (!t.list_id && l.id === lists[0].id));
          const open = items.filter((t) => !t.done);
          const done = items.filter((t) => t.done);
          const k = `${eid}:${l.id}`;
          return `${this._secHead(eid, l.id, l, "todo", open.length)}
            ${open.map((t) => this._todo(eid, t)).join("") || `<div class="none">Pusto</div>`}
            ${
              done.length
                ? `<div class="donebar">
                    <button class="link" data-a="showdone" data-e="${eid}" data-l="${l.id}">${this._showDone.has(k) ? "Ukryj" : "Pokaż"} ukończone (${done.length})</button>
                    <button class="link" data-a="clear" data-e="${eid}" data-l="${l.id}">Wyczyść</button>
                  </div>${this._showDone.has(k) ? done.map((t) => this._todo(eid, t)).join("") : ""}`
                : ""
            }`;
        })
        .join("")}

      <div class="foot">
        <button class="addtask" data-a="new" data-e="${eid}">${icon("mdi:plus")}Dodaj zadanie</button>
        <button class="addlist" data-a="newlist" data-e="${eid}" title="Nowa lista">${icon("mdi:playlist-plus")}</button>
      </div>
    </div>`;
  }

  _secHead(eid, lid, sec, type, count) {
    return `<div class="sechead">
      <button class="secname" data-a="editlist" data-e="${eid}" data-l="${lid}" title="Zmień nazwę / ikonę">
        ${icon(sec.icon, "secicon")}<span>${esc(sec.name)}</span>${count ? `<em>${count}</em>` : ""}
      </button>
      <button class="secadd" data-a="new" data-e="${eid}" data-type="${type}" data-l="${type === "todo" ? lid : ""}" aria-label="Dodaj">${icon("mdi:plus")}</button>
    </div>`;
  }

  _habit(eid, h) {
    const st = Number(h.state || 0);
    const cls = st === 1 ? "good" : st === -1 ? "bad" : "";
    const mark = st === 1 ? `+${h.points ?? 1}` : st === -1 ? `−${h.points ?? 1}` : "";
    return `<button class="chip ${cls}" data-a="score" data-hold="1" data-e="${eid}" data-t="${h.id}" title="Klik: zmiana stanu · przytrzymaj: edycja">
      ${icon(h.icon || (st === 1 ? "mdi:check" : st === -1 ? "mdi:close" : ""), "chipicon")}
      <span>${esc(h.title)}</span>${mark ? `<b>${mark}</b>` : ""}
    </button>`;
  }

  _daily(eid, d) {
    const streak = (d.streak || 0) + (d.done ? 1 : 0);
    const days = d.days?.length === 7 ? "" : DAYS.filter(([k]) => d.days?.includes(k)).map(([, l]) => l).join(" ");
    const meta = [d.due_today ? "" : "nie dziś", days].filter(Boolean).join(" · ");
    return `<div class="row ${d.due_today ? "" : "off"} ${d.done ? "isdone" : ""}">
      <button class="cb ${d.done ? "on" : ""}" data-a="score" data-e="${eid}" data-t="${d.id}" aria-label="Odhacz"></button>
      <div class="tt" data-a="open" data-e="${eid}" data-t="${d.id}">
        <div class="tname">${icon(d.icon, "ticon")}${esc(d.title)}</div>${meta ? `<div class="meta">${meta}</div>` : ""}
      </div>
      ${streak ? `<span class="streak" title="Seria (rekord ${d.best_streak || 0})">🔥${streak}</span>` : ""}
    </div>`;
  }

  _todo(eid, t) {
    const key = `${eid}:${t.id}`;
    const cl = t.checklist || [];
    const clDone = cl.filter((i) => i.done).length;
    const late = !t.done && t.due && t.due < todayIso();
    const meta = [
      t.due ? `<span class="${late ? "late" : ""}">📅 ${fmtDue(t.due)}</span>` : "",
      cl.length ? `☑ ${clDone}/${cl.length}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const isOpen = this._open.has(key);
    return `<div class="row ${t.done ? "isdone" : ""}">
      <button class="cb ${t.done ? "on" : ""}" data-a="score" data-e="${eid}" data-t="${t.id}" aria-label="Odhacz"></button>
      <div class="tt" data-a="open" data-e="${eid}" data-t="${t.id}">
        <div class="tname">${icon(t.icon, "ticon")}${esc(t.title)}</div>${meta ? `<div class="meta">${meta}</div>` : ""}
      </div>
      ${cl.length ? `<button class="exp ${isOpen ? "on" : ""}" data-a="expand" data-e="${eid}" data-t="${t.id}" aria-label="Podlista">${icon("mdi:chevron-down")}</button>` : ""}
    </div>
    ${
      isOpen && cl.length
        ? `<div class="checklist">${cl
            .map(
              (i) => `<div class="cl ${i.done ? "isdone" : ""}">
            <button class="cb small ${i.done ? "on" : ""}" data-a="cl_toggle" data-e="${eid}" data-t="${t.id}" data-i="${i.id}"></button>
            <span>${esc(i.text)}</span></div>`
            )
            .join("")}</div>`
        : ""
    }`;
  }

  // ---------- statystyki ----------
  _stats(ents, gridStyle) {
    const members = ents.map((e) => this._hass.states[e]).filter(Boolean);
    const ranked = [...members].sort((a, b) => Number(b.state) - Number(a.state));
    const maxWeek = Math.max(1, ...ranked.map((s) => Number(s.state)));
    const ranking = `<div class="statbox">
      <div class="sublabel first">Ranking tygodnia</div>
      ${ranked
        .map(
          (s, i) => `<div class="rank">
          <span class="pos">${i + 1}</span>${this._avatar(s, "sm")}
          <span class="rname">${esc(this._name(s))}</span>
          <div class="bar"><i style="width:${Math.max(0, (Number(s.state) / maxWeek) * 100)}%"></i></div>
          <b>${s.state}</b>
        </div>`
        )
        .join("")}
      <div class="hint">Punkty tygodniowe zerują się w poniedziałek o północy.</div>
    </div>`;

    const cards = members
      .map((s) => {
        const a = s.attributes;
        const monthly = Object.entries(a.monthly || {}).slice(-6);
        const maxM = Math.max(1, ...monthly.map(([, v]) => v));
        const weeks = a.weeks || [];
        const maxW = Math.max(1, ...weeks.map((w) => w.points));
        const streaks = [...(a.dailies || [])]
          .map((d) => ({ t: d.title, s: (d.streak || 0) + (d.done ? 1 : 0), b: d.best_streak || 0 }))
          .sort((x, y) => y.s - x.s || y.b - x.b)
          .slice(0, 3);
        const habits = (a.habits || [])
          .map((h) => ({ t: h.title, up: h.up_total || 0, down: h.down_total || 0 }))
          .filter((h) => h.up || h.down)
          .slice(0, 4);
        return `<div class="statbox">
          <div class="shead">${this._avatar(s, "sm")}<b>${esc(this._name(s))}</b></div>
          <div class="tiles">
            <div><b>${s.state}</b><span>ten tydzień</span></div>
            <div><b>${a.last_week_points ?? 0}</b><span>poprzedni</span></div>
            <div><b>${a.month_points ?? 0}</b><span>ten miesiąc</span></div>
          </div>
          <div class="sublabel">Miesiące</div>
          <div class="cols">${monthly
            .map(([k, v]) => {
              const m = Number(k.split("-")[1]);
              return `<div class="col"><span class="v">${v}</span><i style="height:${Math.max(2, (Math.max(v, 0) / maxM) * 100)}%"></i><span class="l">${MONTHS[m - 1]}</span></div>`;
            })
            .join("")}</div>
          <div class="sublabel">Ostatnie tygodnie</div>
          <div class="cols short">${weeks
            .map((w, i) => `<div class="col ${i === weeks.length - 1 ? "cur" : ""}" title="od ${w.start}: ${w.points} pkt"><i style="height:${Math.max(2, (Math.max(w.points, 0) / maxW) * 100)}%"></i></div>`)
            .join("")}</div>
          ${streaks.length ? `<div class="sublabel">Serie</div>${streaks.map((x) => `<div class="srow"><span>${esc(x.t)}</span><span>🔥${x.s} <small>rekord ${x.b}</small></span></div>`).join("")}` : ""}
          ${habits.length ? `<div class="sublabel">Nawyki (dni)</div>${habits.map((h) => `<div class="srow"><span>${esc(h.t)}</span><span><span class="g">+${h.up}</span> <span class="r">−${h.down}</span></span></div>`).join("")}` : ""}
        </div>`;
      })
      .join("");
    return `<div class="stats">${ranking}<div class="grid" ${gridStyle}>${cards}</div></div>`;
  }

  // =============== OKNO DIALOGOWE (pop-up) ===============
  _newTask(eid, type, lid) {
    const t = type || "todo";
    const lists = this._attrs(eid).lists || [];
    this._draft = {
      mode: "task", isNew: true, eid, type: t, list_id: lid || lists[0]?.id || "main",
      title: "", icon: "", notes: "", points: DEFAULT_POINTS[t], pointsTouched: false,
      days: [...ALL_DAYS], due: "", checklist: [], iconsOpen: false,
    };
    this._renderDialog(true);
  }

  _openTask(eid, tid) {
    const a = this._attrs(eid);
    let type, t;
    if ((t = (a.habits || []).find((x) => x.id === tid))) type = "habit";
    else if ((t = (a.dailies || []).find((x) => x.id === tid))) type = "daily";
    else if ((t = (a.todos || []).find((x) => x.id === tid))) type = "todo";
    if (!t) return;
    this._draft = {
      mode: "task", isNew: false, eid, id: tid, type, list_id: t.list_id || (a.lists || [])[0]?.id,
      title: t.title, icon: t.icon || "", notes: t.notes || "", points: t.points ?? DEFAULT_POINTS[type], pointsTouched: true,
      days: [...(t.days || ALL_DAYS)], due: t.due || "", checklist: (t.checklist || []).map((i) => ({ ...i })), iconsOpen: false,
      done: t.done, streak: t.streak, best: t.best_streak,
    };
    this._renderDialog(true);
  }

  _openList(eid, lid) {
    const a = this._attrs(eid);
    const isSection = lid === "habits" || lid === "dailies";
    const src = !lid ? null : isSection ? a.sections?.[lid] : (a.lists || []).find((l) => l.id === lid);
    this._draft = {
      mode: "list", isNew: !lid, eid, id: lid, isSection,
      name: src?.name || "", icon: src?.icon || "mdi:format-list-bulleted", iconsOpen: false,
      canDelete: !!lid && !isSection && (a.lists || []).length > 1,
    };
    this._renderDialog(true);
  }

  _ensureDialog() {
    if (this._dlgHost) return this._dlgRoot;
    const host = document.createElement("div");
    host.className = "taskguru-dialog-host";
    const root = host.attachShadow({ mode: "open" });
    root.addEventListener("click", (e) => {
      if (e.target.classList?.contains("overlay")) return this._closeDialog();
      const el = e.target.closest("[data-d]");
      if (el && !el.disabled) this._dlgAction(el.dataset.d, el);
    });
    root.addEventListener("input", (e) => {
      const f = e.target.dataset.f;
      if (!f || !this._draft) return;
      if (e.target.type === "checkbox") this._draft[f] = e.target.checked;
      else if (f === "points") {
        this._draft.points = Number(e.target.value || 0);
        this._draft.pointsTouched = true;
      } else if (f.startsWith("cl:")) {
        const item = this._draft.checklist[Number(f.slice(3))];
        if (item) item.text = e.target.value;
      } else this._draft[f] = e.target.value;
      if (f === "icon") {
        const prev = root.querySelector(".iconprev");
        if (prev) prev.setAttribute("icon", e.target.value || "mdi:emoticon-outline");
      }
    });
    root.addEventListener("change", (e) => {
      const f = e.target.dataset.f;
      if (f === "eid") {
        this._draft.eid = e.target.value;
        this._draft.list_id = (this._attrs(e.target.value).lists || [])[0]?.id || "main";
        this._renderDialog();
      }
    });
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this._closeDialog();
      if (e.key === "Enter" && e.target.dataset.f === "newitem") {
        e.preventDefault();
        this._dlgAction("cl_add");
      }
    });
    document.body.appendChild(host);
    this._dlgHost = host;
    this._dlgRoot = root;
    this._escHandler = (e) => e.key === "Escape" && this._closeDialog();
    window.addEventListener("keydown", this._escHandler);
    return root;
  }

  _closeDialog() {
    this._draft = null;
    if (this._dlgHost) this._dlgHost.remove();
    if (this._escHandler) window.removeEventListener("keydown", this._escHandler);
    this._dlgHost = this._dlgRoot = this._escHandler = null;
  }

  _dlgAction(a, el) {
    const d = this._draft;
    if (!d) return;
    switch (a) {
      case "close":
        return this._closeDialog();
      case "type":
        d.type = el.dataset.v;
        if (!d.pointsTouched) d.points = DEFAULT_POINTS[d.type];
        return this._renderDialog();
      case "day": {
        const k = el.dataset.v;
        d.days = d.days.includes(k) ? d.days.filter((x) => x !== k) : ALL_DAYS.filter((x) => x === k || d.days.includes(x));
        return this._renderDialog();
      }
      case "preset":
        d.days = el.dataset.v === "all" ? [...ALL_DAYS] : el.dataset.v === "work" ? ALL_DAYS.slice(0, 5) : ALL_DAYS.slice(5);
        return this._renderDialog();
      case "icons":
        d.iconsOpen = !d.iconsOpen;
        return this._renderDialog();
      case "pickicon":
        d.icon = el.dataset.v;
        d.iconsOpen = false;
        return this._renderDialog();
      case "noicon":
        d.icon = "";
        d.iconsOpen = false;
        return this._renderDialog();
      case "list":
        d.list_id = el.dataset.v;
        return this._renderDialog();
      case "cl_add": {
        const input = this._dlgRoot.querySelector("[data-f=newitem]");
        const text = input?.value.trim();
        if (!text) return;
        d.checklist.push({ text, done: false });
        d.newitem = "";
        this._renderDialog();
        this._dlgRoot.querySelector("[data-f=newitem]")?.focus();
        return;
      }
      case "cl_toggle":
        d.checklist[Number(el.dataset.i)].done = !d.checklist[Number(el.dataset.i)].done;
        return this._renderDialog();
      case "cl_del":
        d.checklist.splice(Number(el.dataset.i), 1);
        return this._renderDialog();
      case "save":
        d.error = null;
        return d.mode === "list" ? this._saveList() : this._saveTask();
      case "delete":
        return this._deleteDraft();
    }
  }

  async _saveTask() {
    const d = this._draft;
    const pending = this._dlgRoot.querySelector("[data-f=newitem]")?.value.trim();
    if (pending) d.checklist.push({ text: pending, done: false });
    if (!d.title.trim()) return this._toast("Wpisz nazwę zadania");
    if (d.type === "daily" && !d.days.length) return this._toast("Wybierz przynajmniej jeden dzień");
    const data = { title: d.title.trim(), icon: d.icon || "", notes: d.notes || "", points: Number(d.points) || 0 };
    if (d.type === "daily") data.days = d.days;
    if (d.type === "todo") {
      data.due = d.due || "";
      data.list_id = d.list_id;
      data.checklist = d.checklist.filter((i) => i.text.trim());
    }
    let ok;
    if (d.isNew) {
      if (d.type === "todo" && !data.due) delete data.due;
      ok = await this._call("add_task", d.eid, { type: d.type, ...data });
    } else {
      ok = await this._call("update_task", d.eid, { task_id: d.id, ...data });
    }
    if (ok) this._closeDialog();
  }

  async _saveList() {
    const d = this._draft;
    if (!d.name.trim()) return this._toast("Wpisz nazwę listy");
    const ok = d.isNew
      ? await this._call("add_list", d.eid, { name: d.name.trim(), icon: d.icon || "" })
      : await this._call("update_list", d.eid, { list_id: d.id, name: d.name.trim(), icon: d.icon || "" });
    if (ok) this._closeDialog();
  }

  async _deleteDraft() {
    const d = this._draft;
    const isList = d.mode === "list";
    if (!confirm(isList ? `Usunąć listę „${d.name}” razem z jej zadaniami?` : `Usunąć „${d.title}”?`)) return;
    const ok = isList
      ? await this._call("remove_list", d.eid, { list_id: d.id })
      : await this._call("remove_task", d.eid, { task_id: d.id });
    if (ok) this._closeDialog();
  }

  _iconField(d) {
    return `<div class="frow">
      ${icon("mdi:emoticon-outline", "ficon")}
      <div class="fbody">
        <div class="iconline">
          <button class="iconbtn" data-d="icons" title="Wybierz ikonę">${`<ha-icon class="iconprev" icon="${esc(d.icon || "mdi:emoticon-outline")}"></ha-icon>`}</button>
          <input data-f="icon" value="${esc(d.icon)}" placeholder="Ikona, np. mdi:broom">
          ${d.icon ? `<button class="mini" data-d="noicon">Bez ikony</button>` : ""}
        </div>
        ${
          d.iconsOpen
            ? `<div class="icongrid">${ICONS.map(
                (i) => `<button class="ig ${i === d.icon ? "on" : ""}" data-d="pickicon" data-v="${i}" title="${i}">${icon(i)}</button>`
              ).join("")}</div>
              <div class="hint">Każda ikona z <b>materialdesignicons.com</b>: wpisz mdi:nazwa</div>`
            : ""
        }
      </div>
    </div>`;
  }

  _renderDialog(focusTitle = false) {
    const d = this._draft;
    if (!d) return;
    const root = this._ensureDialog();
    const ents = this._entities();
    let html;

    if (d.mode === "list") {
      html = `
        <div class="dhead">
          <div class="dtitle">${d.isNew ? "Nowa lista" : d.isSection ? "Edytuj sekcję" : "Edytuj listę"}</div>
          <button class="x" data-d="close" aria-label="Zamknij">${icon("mdi:close")}</button>
        </div>
        <div class="dbody">
          <input class="big" data-f="name" value="${esc(d.name)}" placeholder="Nazwa listy">
          ${this._iconField(d)}
          ${d.isNew ? `<div class="hint">Lista pojawi się u: <b>${esc(this._name(this._hass.states[d.eid]))}</b></div>` : ""}
        </div>
        <div class="dfoot">
          ${d.canDelete ? `<button class="danger" data-d="delete">${icon("mdi:delete-outline")}Usuń listę</button>` : ""}
          <span class="grow"></span>
          <button class="ghost" data-d="close">Anuluj</button>
          <button class="primary" data-d="save">Zapisz</button>
        </div>`;
    } else {
      const lists = this._attrs(d.eid).lists || [];
      const typeRow = d.isNew
        ? `<div class="seg">${TYPES.map(
            ([v, l, ic]) => `<button class="${d.type === v ? "on" : ""}" data-d="type" data-v="${v}">${icon(ic)}${l}</button>`
          ).join("")}</div>`
        : `<div class="typetag">${icon(TYPES.find((x) => x[0] === d.type)[2])}${TYPES.find((x) => x[0] === d.type)[1]}</div>`;

      let specific = "";
      if (d.type === "habit") {
        specific = `<div class="frow">${icon("mdi:gesture-tap", "ficon")}<div class="fbody hint">
          Na karcie: 1 klik = <span class="g">zielony +${d.points}</span>, 2 kliki = <span class="r">czerwony −${d.points}</span>, 3 kliki = start. Codziennie o północy wraca do startu.</div></div>`;
      } else if (d.type === "daily") {
        specific = `<div class="frow">${icon("mdi:repeat", "ficon")}<div class="fbody">
          <div class="days">${DAYS.map(([k, l]) => `<button class="day ${d.days.includes(k) ? "on" : ""}" data-d="day" data-v="${k}">${l}</button>`).join("")}</div>
          <div class="presets">
            <button class="mini" data-d="preset" data-v="all">Codziennie</button>
            <button class="mini" data-d="preset" data-v="work">Pn–Pt</button>
            <button class="mini" data-d="preset" data-v="weekend">Weekend</button>
          </div>
          ${!d.isNew ? `<div class="hint">Seria: 🔥${(d.streak || 0) + (d.done ? 1 : 0)} · rekord ${d.best || 0}</div>` : ""}
        </div></div>`;
      } else {
        specific = `
          <div class="frow">${icon("mdi:format-list-bulleted", "ficon")}<div class="fbody">
            <div class="listpick">${lists.map((l) => `<button class="${d.list_id === l.id ? "on" : ""}" data-d="list" data-v="${l.id}">${icon(l.icon)}${esc(l.name)}</button>`).join("")}</div>
          </div></div>
          <div class="frow">${icon("mdi:calendar", "ficon")}<div class="fbody"><input type="date" data-f="due" value="${esc(d.due)}"></div></div>
          <div class="frow">${icon("mdi:checkbox-marked-outline", "ficon")}<div class="fbody">
            ${d.checklist
              .map(
                (i, n) => `<div class="clrow">
                <button class="cb small ${i.done ? "on" : ""}" data-d="cl_toggle" data-i="${n}"></button>
                <input data-f="cl:${n}" value="${esc(i.text)}">
                <button class="mini x2" data-d="cl_del" data-i="${n}" aria-label="Usuń">${icon("mdi:close")}</button>
              </div>`
              )
              .join("")}
            <div class="clrow"><span class="cbph">${icon("mdi:plus")}</span><input data-f="newitem" value="${esc(d.newitem || "")}" placeholder="Dodaj punkt podlisty (Enter)"></div>
          </div></div>`;
      }

      html = `
        <div class="dhead">
          <div class="dtitle">${d.isNew ? "Nowe zadanie" : "Edytuj zadanie"}</div>
          <button class="x" data-d="close" aria-label="Zamknij">${icon("mdi:close")}</button>
        </div>
        <div class="dbody">
          ${typeRow}
          <input class="big" data-f="title" value="${esc(d.title)}" placeholder="Dodaj tytuł">
          <div class="frow">${icon("mdi:account", "ficon")}<div class="fbody">
            ${
              d.isNew
                ? `<select data-f="eid">${ents.map((e) => `<option value="${e}" ${e === d.eid ? "selected" : ""}>${esc(this._name(this._hass.states[e]))}</option>`).join("")}</select>`
                : `<span class="who">${esc(this._name(this._hass.states[d.eid]))}</span>`
            }
          </div></div>
          ${specific}
          ${this._iconField(d)}
          <div class="frow">${icon("mdi:star-outline", "ficon")}<div class="fbody pointsrow">
            <input type="number" class="num" data-f="points" value="${Number(d.points)}"> <span>pkt</span>
          </div></div>
          <div class="frow">${icon("mdi:text", "ficon")}<div class="fbody"><textarea data-f="notes" rows="2" placeholder="Notatka">${esc(d.notes)}</textarea></div></div>
        </div>
        <div class="dfoot">
          ${!d.isNew ? `<button class="danger" data-d="delete">${icon("mdi:delete-outline")}Usuń</button>` : ""}
          <span class="grow"></span>
          <button class="ghost" data-d="close">Anuluj</button>
          <button class="primary" data-d="save">Zapisz</button>
        </div>`;
    }

    // zachowaj przewinięcie i fokus przy przerysowaniu
    const scroll = root.querySelector(".panel")?.scrollTop || 0;
    if (d.error) html = html.replace('<div class="dfoot">', `<div class="err">${esc(d.error)}</div><div class="dfoot">`);
    root.innerHTML = `<style>${DIALOG_STYLE}</style>
      <div class="overlay"><div class="panel" role="dialog" aria-modal="true">${html}</div><div class="toast"></div></div>`;
    root.querySelector(".panel").scrollTop = scroll;
    if (focusTitle) root.querySelector("input.big")?.focus();
  }
}

const BASE_VARS = `
  --tm-accent: var(--primary-color, #03a9f4);
  --tm-ok: var(--success-color, #43a047);
  --tm-bad: var(--error-color, #db4437);
  --tm-muted: var(--secondary-text-color, #727272);
  --tm-line: var(--divider-color, rgba(127,127,127,.2));
  --tm-soft: var(--secondary-background-color, rgba(127,127,127,.08));
  --tm-card: var(--card-background-color, #fff);
  --tm-text: var(--primary-text-color, #212121);
  --tm-on-accent: var(--text-primary-color, #fff);
`;

const SHARED = `
button { font: inherit; color: inherit; cursor: pointer; background: none; border: 0; padding: 0; }
button:disabled { opacity: .3; cursor: default; }
input, select, textarea { font: inherit; color: var(--tm-text); background: var(--tm-soft); border: 1px solid var(--tm-line); border-radius: 8px; padding: 8px 10px; min-width: 0; box-sizing: border-box; }
input:focus, select:focus, textarea:focus { outline: 2px solid var(--tm-accent); outline-offset: -1px; }
ha-icon { --mdc-icon-size: 20px; display: inline-flex; }
.cb { width: 26px; height: 26px; border-radius: 8px; border: 2px solid var(--tm-muted); flex: none; position: relative; }
.cb.small { width: 20px; height: 20px; border-radius: 6px; }
.cb.on { background: var(--tm-ok); border-color: var(--tm-ok); }
.cb.on::after { content: ""; position: absolute; left: 31%; top: 12%; width: 28%; height: 50%; border: solid #fff; border-width: 0 2.5px 2.5px 0; transform: rotate(45deg); }
.hint { font-size: .8em; color: var(--tm-muted); }
.g { color: var(--tm-ok); font-weight: 600; }
.r { color: var(--tm-bad); font-weight: 600; }
.grow { flex: 1; }
.toast { position: absolute; left: 50%; bottom: 14px; transform: translate(-50%, 150%); background: var(--tm-bad); color: #fff; padding: 9px 16px; border-radius: 10px; font-size: .9em; transition: transform .2s, opacity .2s; max-width: 90%; opacity: 0; pointer-events: none; z-index: 5; }
.toast.show { transform: translate(-50%, 0); opacity: 1; }
`;

const CARD_STYLE = `
:host { ${BASE_VARS} }
${SHARED}
ha-card { padding: 14px 14px 18px; position: relative; overflow: hidden; }
.top { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 0 2px 14px; flex-wrap: wrap; }
.top .title { font-size: 1.3em; font-weight: 500; }
.topright { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.tabs { display: flex; background: var(--tm-soft); border-radius: 999px; padding: 3px; }
.tab { padding: 7px 16px; border-radius: 999px; font-size: .92em; color: var(--tm-muted); }
.tab.on { background: var(--tm-card); color: var(--tm-text); box-shadow: 0 1px 3px rgba(0,0,0,.15); }
.newbtn { display: inline-flex; align-items: center; gap: 6px; background: var(--tm-accent); color: var(--tm-on-accent); padding: 8px 16px 8px 12px; border-radius: 999px; font-weight: 500; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; align-items: start; }
.member, .statbox { border: 1px solid var(--tm-line); border-radius: 16px; padding: 12px; min-width: 0; }
.head { display: flex; align-items: center; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid var(--tm-line); }
.avatar { width: 56px; height: 56px; border-radius: 50%; object-fit: cover; flex: none; }
.avatar.sm { width: 28px; height: 28px; font-size: .75em; }
.initials { display: grid; place-items: center; background: var(--tm-accent); color: var(--tm-on-accent); font-weight: 600; font-size: 1.2em; }
.name { flex: 1; min-width: 0; font-size: 1.25em; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pts { text-align: right; line-height: 1; }
.pts b { display: block; font-size: 1.8em; color: var(--tm-accent); font-variant-numeric: tabular-nums; }
.pts span { font-size: .72em; color: var(--tm-muted); }
.sechead { display: flex; align-items: center; justify-content: space-between; margin: 14px 0 6px; }
.secname { display: inline-flex; align-items: center; gap: 6px; font-size: .78em; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; color: var(--tm-muted); padding: 4px 6px 4px 2px; border-radius: 8px; }
.secname:hover { background: var(--tm-soft); }
.secname em { font-style: normal; font-weight: 400; }
.secicon { --mdc-icon-size: 18px; }
.secadd { width: 30px; height: 30px; border-radius: 50%; color: var(--tm-muted); display: grid; place-items: center; }
.secadd:hover { background: var(--tm-soft); color: var(--tm-accent); }
.none { font-size: .85em; color: var(--tm-muted); padding: 2px 4px 4px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 9px 14px; border-radius: 999px; border: 2px solid var(--tm-line); background: var(--tm-card); font-size: .95em; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; transition: background .15s, border-color .15s, color .15s, transform .08s; max-width: 100%; }
.chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chip:active { transform: scale(.95); }
.chip b { font-size: .8em; font-variant-numeric: tabular-nums; }
.chipicon { --mdc-icon-size: 18px; }
.chip.good { background: var(--tm-ok); border-color: var(--tm-ok); color: #fff; }
.chip.bad { border-color: var(--tm-bad); color: var(--tm-bad); background: color-mix(in srgb, var(--tm-bad) 8%, var(--tm-card)); }
.row { display: flex; align-items: center; gap: 10px; padding: 7px 4px; border-radius: 10px; }
.row:hover { background: var(--tm-soft); }
.row.off { opacity: .5; }
.row.isdone .tname, .cl.isdone span { text-decoration: line-through; color: var(--tm-muted); }
.tt { flex: 1; min-width: 0; cursor: pointer; }
.tname { overflow-wrap: anywhere; display: flex; align-items: center; gap: 6px; }
.ticon { --mdc-icon-size: 18px; color: var(--tm-muted); flex: none; }
.meta { font-size: .78em; color: var(--tm-muted); margin-top: 1px; }
.late { color: var(--tm-bad); }
.streak { font-size: .88em; font-variant-numeric: tabular-nums; flex: none; }
.exp { width: 30px; height: 30px; border-radius: 50%; color: var(--tm-muted); transition: transform .15s; flex: none; display: grid; place-items: center; }
.exp.on { transform: rotate(180deg); }
.checklist { margin: 0 4px 6px 44px; border-left: 2px solid var(--tm-line); padding-left: 10px; }
.cl { display: flex; align-items: center; gap: 8px; padding: 4px 0; font-size: .92em; }
.cl span { flex: 1; overflow-wrap: anywhere; }
.donebar { display: flex; justify-content: space-between; margin: 4px 4px 2px; }
.link { color: var(--tm-accent); font-size: .85em; }
.foot { display: flex; gap: 8px; margin-top: 16px; }
.addtask { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 10px; border-radius: 12px; background: color-mix(in srgb, var(--tm-accent) 12%, transparent); color: var(--tm-accent); font-weight: 500; }
.addlist { width: 44px; border-radius: 12px; border: 1px solid var(--tm-line); color: var(--tm-muted); display: grid; place-items: center; }
.stats { display: flex; flex-direction: column; gap: 12px; }
.rank { display: flex; align-items: center; gap: 10px; padding: 5px 0; }
.pos { width: 16px; color: var(--tm-muted); font-variant-numeric: tabular-nums; }
.rname { width: 100px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bar { flex: 1; height: 8px; border-radius: 4px; background: var(--tm-line); overflow: hidden; }
.bar i { display: block; height: 100%; background: var(--tm-accent); border-radius: 4px; }
.rank b { width: 36px; text-align: right; font-variant-numeric: tabular-nums; }
.shead { display: flex; align-items: center; gap: 8px; font-size: 1.05em; }
.tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin: 10px 0; }
.tiles div { background: var(--tm-soft); border-radius: 10px; padding: 8px 4px; text-align: center; }
.tiles b { display: block; font-size: 1.3em; font-variant-numeric: tabular-nums; }
.tiles span { font-size: .72em; color: var(--tm-muted); }
.sublabel { font-size: .72em; text-transform: uppercase; letter-spacing: .06em; color: var(--tm-muted); margin: 12px 0 6px; }
.sublabel.first { margin-top: 0; }
.cols { display: flex; align-items: flex-end; gap: 6px; height: 90px; }
.cols.short { height: 36px; gap: 4px; }
.col { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; height: 100%; gap: 2px; }
.col i { width: 100%; max-width: 30px; background: var(--tm-accent); opacity: .7; border-radius: 4px 4px 0 0; }
.col.cur i, .cols:not(.short) .col:last-child i { opacity: 1; }
.col .v { font-size: .72em; font-variant-numeric: tabular-nums; }
.col .l { font-size: .7em; color: var(--tm-muted); }
.srow { display: flex; justify-content: space-between; gap: 8px; font-size: .88em; padding: 2px 0; }
.srow small { color: var(--tm-muted); }
.empty { padding: 16px; color: var(--tm-muted); text-align: center; }
`;

const DIALOG_STYLE = `
:host { ${BASE_VARS} font-family: var(--paper-font-body1_-_font-family, var(--mdc-typography-font-family, Roboto, system-ui, sans-serif)); }
${SHARED}
.overlay { position: fixed; inset: 0; z-index: 9999; background: rgba(0,0,0,.5); display: flex; align-items: center; justify-content: center; padding: 16px; animation: fade .15s ease-out; }
@keyframes fade { from { opacity: 0; } }
@keyframes pop { from { transform: translateY(12px) scale(.98); opacity: 0; } }
.panel { background: var(--tm-card); color: var(--tm-text); width: 100%; max-width: 560px; max-height: calc(100vh - 32px); overflow: auto; border-radius: 18px; box-shadow: 0 12px 40px rgba(0,0,0,.35); animation: pop .18s ease-out; display: flex; flex-direction: column; }
.dhead { display: flex; align-items: center; justify-content: space-between; padding: 14px 14px 4px 20px; border-top: 5px solid var(--tm-accent); border-radius: 18px 18px 0 0; }
.dtitle { font-size: 1.1em; font-weight: 600; }
.x { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; color: var(--tm-muted); }
.x:hover { background: var(--tm-soft); }
.dbody { padding: 8px 20px 12px; display: flex; flex-direction: column; gap: 12px; }
.big { font-size: 1.35em; padding: 10px 2px; border: 0; border-bottom: 2px solid var(--tm-line); border-radius: 0; background: none; width: 100%; }
.big:focus { outline: none; border-bottom-color: var(--tm-accent); }
.seg { display: flex; background: var(--tm-soft); border-radius: 12px; padding: 3px; gap: 2px; }
.seg button { flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 9px 6px; border-radius: 10px; color: var(--tm-muted); font-size: .95em; }
.seg button.on { background: var(--tm-card); color: var(--tm-accent); box-shadow: 0 1px 3px rgba(0,0,0,.15); font-weight: 500; }
.typetag { display: inline-flex; align-items: center; gap: 6px; color: var(--tm-accent); font-size: .9em; font-weight: 500; }
.frow { display: flex; gap: 14px; align-items: flex-start; }
.ficon { color: var(--tm-muted); margin-top: 9px; flex: none; }
.fbody { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.fbody.hint { margin-top: 9px; line-height: 1.45; display: block; }
.err { margin: 0 20px 4px; padding: 10px 12px; border-radius: 10px; background: color-mix(in srgb, var(--tm-bad) 14%, transparent); color: var(--tm-bad); font-size: .9em; overflow-wrap: anywhere; }
.fbody select, .fbody textarea, .fbody input[type=date] { width: 100%; }
textarea { resize: vertical; }
.who { padding-top: 8px; }
.days { display: flex; gap: 5px; flex-wrap: wrap; }
.day { width: 42px; padding: 8px 0; border-radius: 10px; border: 1px solid var(--tm-line); font-size: .9em; }
.day.on { background: var(--tm-accent); border-color: var(--tm-accent); color: var(--tm-on-accent); }
.presets { display: flex; gap: 6px; flex-wrap: wrap; }
.mini { font-size: .82em; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--tm-line); color: var(--tm-muted); display: inline-flex; align-items: center; }
.mini.x2 { padding: 4px; border: 0; }
.listpick { display: flex; flex-wrap: wrap; gap: 6px; }
.listpick button { display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 999px; border: 1px solid var(--tm-line); font-size: .92em; }
.listpick button.on { border-color: var(--tm-accent); background: color-mix(in srgb, var(--tm-accent) 12%, transparent); color: var(--tm-accent); font-weight: 500; }
.listpick ha-icon { --mdc-icon-size: 18px; }
.clrow { display: flex; align-items: center; gap: 8px; }
.clrow input { flex: 1; }
.cbph { width: 20px; display: grid; place-items: center; color: var(--tm-muted); }
.cbph ha-icon { --mdc-icon-size: 18px; }
.iconline { display: flex; gap: 8px; align-items: center; }
.iconline input { flex: 1; }
.iconbtn { width: 42px; height: 40px; border-radius: 10px; border: 1px solid var(--tm-line); display: grid; place-items: center; flex: none; color: var(--tm-accent); }
.icongrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(42px, 1fr)); gap: 4px; background: var(--tm-soft); padding: 8px; border-radius: 12px; }
.ig { height: 40px; border-radius: 10px; display: grid; place-items: center; color: var(--tm-text); }
.ig:hover { background: var(--tm-card); }
.ig.on { background: var(--tm-accent); color: var(--tm-on-accent); }
.pointsrow { flex-direction: row; align-items: center; gap: 8px; }
.num { width: 90px; }
.dfoot { display: flex; align-items: center; gap: 8px; padding: 12px 20px 18px; border-top: 1px solid var(--tm-line); position: sticky; bottom: 0; background: var(--tm-card); }
.dfoot button { padding: 10px 18px; border-radius: 10px; display: inline-flex; align-items: center; gap: 6px; font-weight: 500; }
.primary { background: var(--tm-accent); color: var(--tm-on-accent); }
.ghost { border: 1px solid var(--tm-line) !important; }
.danger { color: var(--tm-bad); padding-left: 8px !important; }
@media (max-width: 520px) { .overlay { padding: 0; align-items: flex-end; } .panel { border-radius: 18px 18px 0 0; max-height: 92vh; } }
`;

if (!customElements.get("taskguru-card")) {
  customElements.define("taskguru-card", TaskGuruCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "taskguru-card",
    name: "Task Guru",
    description: "Nawyki, codzienne i listy zadań domowników z punktacją tygodniową.",
  });
  console.info(`%c TASKGURU-CARD %c ${TM_VERSION} `, "background:#03a9f4;color:#fff", "");
}
