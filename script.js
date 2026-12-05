"use strict";

const API_URL = "https://mental-health-score-mpjj.onrender.com/predict";  // Change this to your FastAPI backend URL if needed

/* ---------- Gauge + signal settings (frontend display only) ----------
   The backend does not define a score scale. The 0-10 range and the signal
   bands below are display settings: change them here if your scale differs. */
const SCORE_MIN = 0;
const SCORE_MAX = 10;
const SIGNAL_BANDS = [
  { below: 4,        label: "Low signal",      color: "#e0674f", text: "The model's estimate sits in the lower part of the 0\u201310 scale." },
  { below: 7,        label: "Moderate signal", color: "#f1b24a", text: "The model's estimate sits in the middle of the 0\u201310 scale." },
  { below: Infinity, label: "Strong signal",   color: "#5fd49a", text: "The model's estimate sits in the upper part of the 0\u201310 scale." },
];

// Mirrors the backend StudentData Pydantic model.
const FIELDS = {
  age:                     { type: "int",    min: 10, max: 100 },
  gender:                  { type: "choice" },
  country:                 { type: "text" },
  academic_level:          { type: "choice" },
  most_used_platform:      { type: "choice" },
  purpose_of_use:          { type: "choice" },
  avg_daily_usage_hours:   { type: "float",  min: 0, max: 24 },
  daily_unlocks:           { type: "int",    min: 0 },
  study_hours:             { type: "float",  min: 0, max: 24 },
  physical_activity_hours: { type: "float",  min: 0, max: 24 },
  sleep_hours_per_night:   { type: "float",  min: 0, max: 24 },
  stress_level:            { type: "choice" },
};

const form = document.getElementById("predictionForm");
const submitBtn = document.getElementById("submitBtn");
const panel = document.getElementById("signalPanel");
const scoreValue = document.getElementById("scoreValue");
const signalLabel = document.getElementById("signalLabel");
const signalText = document.getElementById("signalText");
const resetBtn = document.getElementById("resetBtn");
const errorBanner = document.getElementById("errorBanner");
const errorTitle = document.getElementById("errorTitle");
const errorMessage = document.getElementById("errorMessage");
const arc = document.getElementById("gaugeArc");
const needle = document.getElementById("gaugeNeedle");
const ticksGroup = document.getElementById("gaugeTicks");
const loadingText = document.getElementById("loadingText");
const deltaText = document.getElementById("deltaText");
const ecgLine = document.getElementById("ecgLine");
const ecgCaption = document.getElementById("ecgCaption");
const ECG_CAPTIONS = { idle: "Standby", loading: "Scanning", result: "Signal locked" };

const LOADING_MESSAGES = [
  "Analyzing your lifestyle data...",
  "Running your habits through the model...",
  "Preparing your signal...",
];
let loadingTimer = null;

/* ---------- Gauge ---------- */

const ARC_LENGTH = Math.PI * 110;
let gaugeRatio = 0;
let rafId = null;

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);

function buildTicks() {
  const svgNS = "http://www.w3.org/2000/svg";
  for (let i = 0; i <= 20; i++) {
    const major = i % 2 === 0;
    const angle = Math.PI - (i / 20) * Math.PI;
    const r1 = 126, r2 = major ? 140 : 134;
    const line = document.createElementNS(svgNS, "line");
    line.setAttribute("x1", 150 + r1 * Math.cos(angle));
    line.setAttribute("y1", 150 - r1 * Math.sin(angle));
    line.setAttribute("x2", 150 + r2 * Math.cos(angle));
    line.setAttribute("y2", 150 - r2 * Math.sin(angle));
    line.setAttribute("class", major ? "tick major" : "tick");
    ticksGroup.appendChild(line);
  }
}

function drawGauge(arcRatio, needleRatio) {
  const a = clamp(arcRatio, 0, 1);
  arc.style.strokeDashoffset = ARC_LENGTH * (1 - a);
  arc.style.opacity = a > 0.005 ? 1 : 0;
  const n = clamp(needleRatio, -0.03, 1.03);
  needle.setAttribute("transform", `rotate(${-90 + n * 180} 150 150)`);
  gaugeRatio = a;
}

function stopAnimation() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
}

// Needle sweeps back and forth while the backend is working.
function startScanning() {
  stopAnimation();
  const t0 = performance.now();
  const tick = (now) => {
    const t = (now - t0) / 1000;
    const r = 0.46 - 0.46 * Math.cos(t * 2.6);
    drawGauge(r, r);
    rafId = requestAnimationFrame(tick);
  };
  rafId = requestAnimationFrame(tick);
}

// Smoothly moves the needle to the real score and counts the number up.
function animateToScore(score, duration = 1900) {
  stopAnimation();
  const fromRatio = gaugeRatio;
  const toRatio = clamp((score - SCORE_MIN) / (SCORE_MAX - SCORE_MIN), 0, 1);
  const t0 = performance.now();
  const tick = (now) => {
    const p = clamp((now - t0) / duration, 0, 1);
    const arcR = fromRatio + (toRatio - fromRatio) * easeOutCubic(p);
    const needleR = fromRatio + (toRatio - fromRatio) * easeOutBack(p);
    drawGauge(arcR, needleR);
    scoreValue.textContent = (score * easeOutCubic(p)).toFixed(2);
    if (p < 1) rafId = requestAnimationFrame(tick);
    else { drawGauge(toRatio, toRatio); scoreValue.textContent = score.toFixed(2); rafId = null; }
  };
  rafId = requestAnimationFrame(tick);
}

function resetGauge() {
  stopAnimation();
  const fromRatio = gaugeRatio;
  const t0 = performance.now();
  const tick = (now) => {
    const p = clamp((now - t0) / 600, 0, 1);
    const r = fromRatio * (1 - easeOutCubic(p));
    drawGauge(r, r);
    if (p < 1) rafId = requestAnimationFrame(tick); else rafId = null;
  };
  rafId = requestAnimationFrame(tick);
  scoreValue.textContent = "0.00";
}

function getBand(score) {
  return SIGNAL_BANDS.find((b) => score < b.below);
}

/* ---------- Validation ---------- */

const fieldHolder = (name) => form.querySelector(`[data-field="${name}"]`);

function setFieldError(name, message) {
  fieldHolder(name).classList.toggle("invalid", Boolean(message));
  form.querySelector(`[data-error-for="${name}"]`).textContent = message || "";
}

function clearErrors() {
  Object.keys(FIELDS).forEach((name) => setFieldError(name, ""));
  errorBanner.hidden = true;
}

function validateField(name) {
  const rule = FIELDS[name];
  const raw = String(form.elements[name].value).trim();
  if (raw === "") return rule.type === "choice" ? "Please select an option." : "This field is required.";
  if (rule.type === "int" || rule.type === "float") {
    const num = Number(raw);
    if (!Number.isFinite(num)) return "Enter a valid number.";
    if (rule.type === "int" && !Number.isInteger(num)) return "Enter a whole number.";
    if (rule.min !== undefined && num < rule.min) return `Must be at least ${rule.min}.`;
    if (rule.max !== undefined && num > rule.max) return `Must be at most ${rule.max}.`;
  }
  return "";
}

function validateForm() {
  let firstInvalid = null;
  Object.keys(FIELDS).forEach((name) => {
    const message = validateField(name);
    setFieldError(name, message);
    if (message && !firstInvalid) firstInvalid = name;
  });
  if (firstInvalid) {
    const target = form.querySelector(`[name="${firstInvalid}"]`);
    target.focus();
    fieldHolder(firstInvalid).scrollIntoView({ behavior: "smooth", block: "center" });
  }
  return !firstInvalid;
}

function buildPayload() {
  const payload = {};
  Object.entries(FIELDS).forEach(([name, rule]) => {
    const raw = String(form.elements[name].value).trim();
    payload[name] = rule.type === "int" ? parseInt(raw, 10) : rule.type === "float" ? parseFloat(raw) : raw;
  });
  return payload;
}

/* ---------- UI state ---------- */

function showError(title, message) {
  errorTitle.textContent = title;
  errorMessage.textContent = message;
  errorBanner.hidden = false;
  errorBanner.scrollIntoView({ behavior: "smooth", block: "center" });
}

function setLoading(isLoading) {
  submitBtn.disabled = isLoading;
  submitBtn.classList.toggle("loading", isLoading);
  submitBtn.querySelector(".btn-label").textContent = isLoading ? "Reading..." : "Read my signal";
}

function setPanelState(state) {
  panel.dataset.state = state;
  ecgCaption.textContent = ECG_CAPTIONS[state] || "";
  clearInterval(loadingTimer);
  if (state === "loading") {
    let i = 0;
    loadingText.textContent = LOADING_MESSAGES[0];
    loadingTimer = setInterval(() => {
      i = (i + 1) % LOADING_MESSAGES.length;
      loadingText.textContent = LOADING_MESSAGES[i];
    }, 1800);
  }
}

// FastAPI 422: { detail: [{ loc: [...], msg: "..." }] }
function handleValidationErrors(detail) {
  const general = [];
  if (Array.isArray(detail)) {
    detail.forEach((item) => {
      const field = Array.isArray(item.loc) ? item.loc[item.loc.length - 1] : null;
      if (field && FIELDS[field]) setFieldError(field, item.msg);
      else general.push(item.msg);
    });
  } else if (typeof detail === "string") general.push(detail);
  showError("Some inputs were rejected by the server", general.length ? general.join("\n") : "Please correct the highlighted fields and try again.");
}

function showResult(score, previousScore) {
  const band = getBand(score);
  if (typeof previousScore === "number") {
    const diff = score - previousScore;
    deltaText.textContent = Math.abs(diff) < 0.005
      ? "No change vs previous check"
      : `${diff > 0 ? "\u25B2" : "\u25BC"} ${Math.abs(diff).toFixed(2)} vs previous check`;
    deltaText.hidden = false;
  } else {
    deltaText.hidden = true;
  }
  panel.style.setProperty("--signal", band.color);
  signalLabel.textContent = band.label;
  signalText.textContent = band.text;
  setPanelState("result");
  ecgCaption.textContent = band.label;
  animateToScore(score);
}

/* ---------- Events ---------- */

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearErrors();
  if (!validateForm()) return;

  const payload = buildPayload();
  setLoading(true);
  setPanelState("loading");
  startScanning();
  if (window.matchMedia("(max-width: 920px)").matches) panel.scrollIntoView({ behavior: "smooth", block: "center" });

  const fail = (title, message) => {
    setLoading(false);
    setPanelState("idle");
    resetGauge();
    showError(title, message);
  };

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    let data = null;
    try { data = await response.json(); } catch (_) { /* non-JSON body */ }

    if (!response.ok) {
      if (response.status === 422) { fail("Some inputs were rejected by the server", ""); handleValidationErrors(data && data.detail); }
      else fail(`Server error (${response.status})`, "The prediction service could not process your request. Please try again.");
      return;
    }

    const score = data && data.predicted_mental_health_score;
    if (typeof score !== "number") {
      fail("Unexpected response", "The server replied, but no prediction score was found in the response.");
      return;
    }

    setLoading(false);
    const previous = loadHistory()[0];
    saveHistory(payload, score);
    showResult(score, previous ? previous.score : null);
  } catch (error) {
    fail("Cannot reach the prediction server", "Make sure your FastAPI backend is running at http://127.0.0.1:8000 and try again.");
  }
});

Object.keys(FIELDS).forEach((name) => {
  form.querySelectorAll(`[name="${name}"]`).forEach((el) => {
    const evt = el.tagName === "SELECT" || el.type === "radio" ? "change" : "blur";
    el.addEventListener(evt, () => setFieldError(name, validateField(name)));
    el.addEventListener("input", () => {
      if (fieldHolder(name).classList.contains("invalid")) setFieldError(name, validateField(name));
    });
  });
});

resetBtn.addEventListener("click", () => {
  form.reset();
  clearErrors();
  setPanelState("idle");
  resetGauge();
  window.scrollTo({ top: 0, behavior: "smooth" });
});

// One heartbeat = P wave, QRS spike, T wave. Four beats make a seamless 600-unit loop.
function buildEcg() {
  let d = "M0 30";
  for (let b = 0; b < 4; b++) {
    const x = b * 150;
    d += ` H${x + 38} Q${x + 45} 22 ${x + 52} 30 H${x + 68} L${x + 72} 34 L${x + 78} 4 L${x + 85} 52 L${x + 90} 30 H${x + 104} Q${x + 116} 14 ${x + 128} 30 H${x + 150}`;
  }
  ecgLine.setAttribute("d", d);
}

buildTicks();
buildEcg();
drawGauge(0, 0);

/* ---------- Card progress + reveal ---------- */

function updateCardProgress() {
  form.querySelectorAll("[data-card]").forEach((card) => {
    const names = [...card.querySelectorAll("[data-field]")].map((el) => el.dataset.field);
    const done = names.filter((n) => String(form.elements[n].value).trim() !== "").length;
    const chip = card.querySelector("[data-progress]");
    chip.textContent = `${done}/${names.length}`;
    chip.classList.toggle("complete", done === names.length);
  });
}
form.addEventListener("input", updateCardProgress);
form.addEventListener("change", updateCardProgress);
form.addEventListener("reset", () => setTimeout(updateCardProgress, 0));

const revealItems = document.querySelectorAll(".reveal");
if ("IntersectionObserver" in window) {
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) { entry.target.classList.add("visible"); observer.unobserve(entry.target); }
    });
  }, { threshold: 0.12 });
  revealItems.forEach((el, i) => { el.style.transitionDelay = `${i * 70}ms`; observer.observe(el); });
} else {
  revealItems.forEach((el) => el.classList.add("visible"));
}

/* ---------- History (stored in this browser only) ---------- */

const HISTORY_KEY = "mental_health_signal_history_v1";
const HISTORY_LIMIT = 30;
const historyBtn = document.getElementById("historyBtn");
const historyClose = document.getElementById("historyClose");
const historyOverlay = document.getElementById("historyOverlay");
const historyDrawer = document.getElementById("historyDrawer");
const historyCount = document.getElementById("historyCount");
const historyStats = document.getElementById("historyStats");
const historyList = document.getElementById("historyList");
const historyClear = document.getElementById("historyClear");
let clearTimer = null;

function loadHistory() {
  try {
    const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(list) ? list.filter((e) => e && typeof e.score === "number" && e.inputs && e.id) : [];
  } catch (_) { return []; }
}

function persistHistory(list) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, HISTORY_LIMIT))); } catch (_) { /* storage unavailable */ }
}

function saveHistory(inputs, score) {
  const list = loadHistory();
  list.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), time: new Date().toISOString(), score, inputs });
  persistHistory(list);
  renderHistory();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function buildSparkline(list) {
  const svgNS = "http://www.w3.org/2000/svg";
  const points = list.slice(0, 12).reverse();
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", "0 0 200 50");
  svg.setAttribute("class", "spark");
  svg.setAttribute("preserveAspectRatio", "none");
  const coords = points.map((e, i) => {
    const x = points.length === 1 ? 100 : (i / (points.length - 1)) * 190 + 5;
    const y = 45 - clamp((e.score - SCORE_MIN) / (SCORE_MAX - SCORE_MIN), 0, 1) * 40;
    return [x, y];
  });
  if (coords.length > 1) {
    const line = document.createElementNS(svgNS, "polyline");
    line.setAttribute("points", coords.map((c) => c.join(",")).join(" "));
    line.setAttribute("fill", "none");
    svg.appendChild(line);
  }
  const last = coords[coords.length - 1];
  const dot = document.createElementNS(svgNS, "circle");
  dot.setAttribute("cx", last[0]); dot.setAttribute("cy", last[1]); dot.setAttribute("r", 4);
  svg.appendChild(dot);
  return svg;
}

function renderHistory() {
  const list = loadHistory();
  historyCount.textContent = list.length;
  historyStats.replaceChildren();
  historyList.replaceChildren();
  historyStats.hidden = list.length === 0;
  historyClear.hidden = list.length === 0;

  if (list.length === 0) {
    historyList.appendChild(el("div", "history-empty", "No checks yet. Your predictions will appear here after you run one."));
    return;
  }

  const avg = list.reduce((sum, e) => sum + e.score, 0) / list.length;
  const row = el("div", "stat-row");
  [["Checks", String(list.length)], ["Average", avg.toFixed(2)], ["Latest", list[0].score.toFixed(2)]].forEach(([label, value]) => {
    const stat = el("div", "stat");
    stat.append(el("b", "", value), el("span", "", label));
    row.appendChild(stat);
  });
  historyStats.append(row, buildSparkline(list));

  list.forEach((entry) => {
    const band = getBand(entry.score);
    const item = el("div", "h-item");

    const top = el("div", "h-top");
    const score = el("div", "h-score", entry.score.toFixed(2));
    score.appendChild(el("small", "", "/10"));
    const pill = el("span", "h-pill");
    const dot = el("i");
    dot.style.background = band.color;
    pill.append(dot, document.createTextNode(band.label));
    top.append(score, pill);

    const when = new Date(entry.time);
    const time = el("div", "h-time", isNaN(when) ? "" : when.toLocaleString([], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }));

    const i = entry.inputs;
    const chips = el("div", "h-chips");
    [`${i.age} yrs`, i.most_used_platform, `${i.avg_daily_usage_hours}h screen`, `${i.sleep_hours_per_night}h sleep`, `${i.stress_level} stress`]
      .forEach((text) => chips.appendChild(el("span", "", String(text))));

    const actions = el("div", "h-actions");
    const use = el("button", "h-use", "Reuse inputs");
    use.type = "button";
    use.addEventListener("click", () => reuseInputs(entry.inputs));
    const del = el("button", "", "Delete");
    del.type = "button";
    del.addEventListener("click", () => { persistHistory(loadHistory().filter((e) => e.id !== entry.id)); renderHistory(); });
    actions.append(use, del);

    item.append(top, time, chips, actions);
    historyList.appendChild(item);
  });
}

function reuseInputs(inputs) {
  Object.keys(FIELDS).forEach((name) => {
    if (inputs[name] === undefined) return;
    form.querySelectorAll(`[name="${name}"]`).forEach((node) => {
      if (node.type === "radio") node.checked = node.value === String(inputs[name]);
      else node.value = inputs[name];
    });
  });
  clearErrors();
  updateCardProgress();
  closeHistory();
  form.scrollIntoView({ behavior: "smooth", block: "start" });
}

function openHistory() {
  renderHistory();
  document.body.classList.add("history-open");
  historyDrawer.setAttribute("aria-hidden", "false");
  historyClose.focus();
}

function closeHistory() {
  document.body.classList.remove("history-open");
  historyDrawer.setAttribute("aria-hidden", "true");
  historyBtn.focus({ preventScroll: true });
}

historyBtn.addEventListener("click", openHistory);
historyClose.addEventListener("click", closeHistory);
historyOverlay.addEventListener("click", closeHistory);
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && document.body.classList.contains("history-open")) closeHistory(); });

historyClear.addEventListener("click", () => {
  if (!historyClear.classList.contains("confirm")) {
    historyClear.classList.add("confirm");
    historyClear.textContent = "Click again to confirm";
    clearTimer = setTimeout(() => { historyClear.classList.remove("confirm"); historyClear.textContent = "Clear all history"; }, 3000);
    return;
  }
  clearTimeout(clearTimer);
  historyClear.classList.remove("confirm");
  historyClear.textContent = "Clear all history";
  persistHistory([]);
  renderHistory();
});

renderHistory();
updateCardProgress();
const score3d = document.getElementById("score3d");
document.addEventListener("mousemove", (e) => {
  const x = e.clientX / window.innerWidth - 0.5;
  const y = e.clientY / window.innerHeight - 0.5;
  score3d.style.setProperty("--ry", `${-14 + x * 16}deg`);
  score3d.style.setProperty("--rx", `${16 - y * 12}deg`);
});
