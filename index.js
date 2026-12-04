let RAW_DATA = [];
let filteredData = [];
let currentPage = 1;
let isUnlocked = false;
let GLOBAL_C = 0;
let GLOBAL_M = 0;
const PAGE_SIZE = 50;
const STORAGE_KEY = "FEEDBACK_SECRET_KEY";

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function decryptPayload(payload, password) {
  const enc = new TextEncoder();
  const salt = base64ToBytes(payload.salt);
  const iv = base64ToBytes(payload.iv);
  const ciphertext = base64ToBytes(payload.data);

  const keyMaterial = await crypto.subtle.importKey(
    "raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]
  );

  const aesKey = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );

  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    aesKey,
    ciphertext
  );

  return JSON.parse(new TextDecoder().decode(decryptedBuffer));
}

function lockReport(statusText = "Locked (Click 'Lock / Unlock' to open)") {
  isUnlocked = false;
  RAW_DATA = [];
  filteredData = [];
  GLOBAL_C = 0;
  GLOBAL_M = 0;
  document.getElementById("recordsBody").innerHTML = "";
  document.getElementById("byNameBody").innerHTML = "";
  document.getElementById("byMonthBody").innerHTML = "";
  document.getElementById("trendBody").innerHTML = "";
  document.getElementById("statCount").textContent = "0";
  document.getElementById("statAvg").textContent = "-";
  document.getElementById("statSubjects").textContent = "0";
  document.getElementById("statAuthors").textContent = "0";
  document.getElementById("statBaselineC").textContent = "-";
  document.getElementById("statMinM").textContent = "0";
  document.getElementById("pageInfo").textContent = "Page 1";
  document.getElementById("dataStatus").textContent = statusText;
}

async function unlockReport(promptIfMissing = true) {
  const statusEl = document.getElementById("dataStatus");

  if (typeof ENCRYPTED_DATA === "undefined") {
    statusEl.textContent = "Error: feedback_data.encrypted.js not found.";
    return;
  }

  let password = localStorage.getItem(STORAGE_KEY);
  if (!password) {
    if (!promptIfMissing) {
      lockReport("Locked (Click 'Lock / Unlock' to enter key)");
      return;
    }
    password = prompt("Paste your key from secret_key.txt to unlock report:");
    if (!password) {
      lockReport("Locked (Click 'Lock / Unlock' to enter key)");
      return;
    }
  }

  try {
    statusEl.textContent = "Decrypting...";
    RAW_DATA = await decryptPayload(ENCRYPTED_DATA, password.trim());
    localStorage.setItem(STORAGE_KEY, password.trim());
    isUnlocked = true;
  } catch (err) {
    localStorage.removeItem(STORAGE_KEY);
    lockReport("Decryption failed: Invalid key.");
    if (promptIfMissing) {
      alert("Wrong key! Click 'Lock / Unlock' and paste the exact key from secret_key.txt.");
    }
    return;
  }

  // Calculate and cache global baseline C and minimum count m once from full dataset
  const scoredRecords = RAW_DATA.filter(r => typeof r.score === "number");
  const uniqueSubjectCount = new Set(RAW_DATA.map(r => r.subject).filter(Boolean)).size;

  GLOBAL_C = scoredRecords.length
    ? scoredRecords.reduce((acc, r) => acc + r.score, 0) / scoredRecords.length
    : 0;
  GLOBAL_M = uniqueSubjectCount
    ? Math.max(1, Math.round(scoredRecords.length / uniqueSubjectCount))
    : 1;

  document.getElementById("statBaselineC").textContent = scoredRecords.length ? GLOBAL_C.toFixed(2) : "-";
  document.getElementById("statMinM").textContent = GLOBAL_M.toLocaleString();

  statusEl.textContent = `Unlocked ${RAW_DATA.length.toLocaleString()} total records`;

  // Populate Subject and Author dropdowns (clear old options first)
  const subSel = document.getElementById("filterSubject");
  subSel.innerHTML = '<option value="">All Subjects</option>';
  const subjects = [...new Set(RAW_DATA.map(r => r.subject).filter(Boolean))].sort();
  subjects.forEach(s => subSel.add(new Option(s, s)));

  const authSel = document.getElementById("filterAuthor");
  authSel.innerHTML = '<option value="">All Authors</option>';
  const authors = [...new Set(RAW_DATA.map(r => r.author).filter(Boolean))].sort();
  authors.forEach(a => authSel.add(new Option(a, a)));

  applyFilters();
}

async function init() {
  document.getElementById("btnLock").addEventListener("click", () => {
    if (isUnlocked) {
      lockReport();
    } else {
      unlockReport(true);
    }
  });

  document.getElementById("byNameBody").addEventListener("click", (e) => {
    const link = e.target.closest(".subject-link");
    if (!link) return;
    e.preventDefault();
    document.getElementById("filterSubject").value = link.dataset.subject;
    currentPage = 1;
    applyFilters();
    const recordsTabBtn = document.querySelector('.tab-btn[data-tab="records"]');
    switchTab("records", recordsTabBtn);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  // Attach filter & sort listeners once
  ["filterSubject", "filterAuthor", "filterStart", "filterEnd", "filterMinScore", "filterMaxScore", "filterKeyword", "sortBy"]
    .forEach(id => document.getElementById(id).addEventListener("input", () => {
      if (!isUnlocked) return;
      currentPage = 1;
      applyFilters();
    }));

  document.getElementById("btnReset").addEventListener("click", resetFilters);
  document.getElementById("prevPage").addEventListener("click", () => changePage(-1));
  document.getElementById("nextPage").addEventListener("click", () => changePage(1));

  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab, btn));
  });

  // Automatically try unlocking with saved key in localStorage (without prompting on initial load)
  await unlockReport(false);
}

function applyFilters() {
  const subject = document.getElementById("filterSubject").value;
  const author = document.getElementById("filterAuthor").value;
  const start = document.getElementById("filterStart").value;
  const end = document.getElementById("filterEnd").value;
  const minS = document.getElementById("filterMinScore").value;
  const maxS = document.getElementById("filterMaxScore").value;
  const kw = document.getElementById("filterKeyword").value.trim().toLowerCase();
  const sortBy = document.getElementById("sortBy").value;

  filteredData = RAW_DATA.filter(r => {
    if (subject && r.subject !== subject) return false;
    if (author && r.author !== author) return false;
    const d = (r.timestamp || "").slice(0, 10);
    if (start && d < start) return false;
    if (end && d > end) return false;
    if (minS !== "" && (r.score === null || r.score < Number(minS))) return false;
    if (maxS !== "" && (r.score === null || r.score > Number(maxS))) return false;
    if (kw) {
      const hay = `${r.message || ""} ${r.evaluation || ""} ${r.subject || ""} ${r.author || ""}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  filteredData.sort((a, b) => {
    if (sortBy === "id_desc") return b.record_id - a.record_id;
    if (sortBy === "score_desc") return (b.score ?? -1) - (a.score ?? -1);
    if (sortBy === "score_asc") return (a.score ?? 999) - (b.score ?? 999);
    if (sortBy === "chat_id") return (a.chat_id || "").localeCompare(b.chat_id || "") || a.record_id - b.record_id;
    return a.record_id - b.record_id;
  });

  updateSummary();
  renderRecords();
  renderByName();
  renderByMonth();
  renderTrend();
}

function updateSummary() {
  document.getElementById("statCount").textContent = filteredData.length.toLocaleString();
  const validScores = filteredData.map(r => r.score).filter(s => typeof s === "number");
  const avg = validScores.length ? (validScores.reduce((a, b) => a + b, 0) / validScores.length).toFixed(2) : "-";
  document.getElementById("statAvg").textContent = avg;
  document.getElementById("statSubjects").textContent = new Set(filteredData.map(r => r.subject)).size;
  document.getElementById("statAuthors").textContent = new Set(filteredData.map(r => r.author)).size;
}

function scoreBadge(score) {
  if (score === null || score === undefined) return `<span class="badge score-na">N/A</span>`;
  const cls = score >= 7 ? "score-high" : score >= 5 ? "score-mid" : "score-low";
  return `<span class="badge ${cls}">${score}</span>`;
}

function escapeHtml(str) {
  return String(str || "").replace(/[&<>"']/g, m => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[m]));
}

function renderRecords() {
  const container = document.getElementById("recordsBody");
  const totalPages = Math.max(1, Math.ceil(filteredData.length / PAGE_SIZE));
  currentPage = Math.min(currentPage, totalPages);
  const start = (currentPage - 1) * PAGE_SIZE;
  const slice = filteredData.slice(start, start + PAGE_SIZE);

  if (slice.length === 0) {
    container.innerHTML = `<div class="feedback-card"><div class="card-eval-text">No matching feedback records found.</div></div>`;
  } else {
    container.innerHTML = slice.map(r => `
      <div class="feedback-card">
        <div class="card-header">
          <div class="card-meta-group">
            <div class="meta-item">
              <span class="card-label">ID / Chat</span>
              <div class="meta-value"><code>#${r.record_id}</code><br><small>${escapeHtml(r.chat_id)}</small></div>
            </div>
            <div class="meta-item">
              <span class="card-label">Timestamp</span>
              <div class="meta-value">${escapeHtml((r.timestamp || "").replace("T", " "))}</div>
            </div>
            <div class="meta-item">
              <span class="card-label">Subject</span>
              <div class="meta-value"><strong>${escapeHtml(r.subject)}</strong></div>
            </div>
            <div class="meta-item">
              <span class="card-label">Author</span>
              <div class="meta-value">${escapeHtml(r.author)}<br><small>${escapeHtml(r.user_id)}</small></div>
            </div>
          </div>
          <div class="card-score">
            ${scoreBadge(r.score)}
          </div>
        </div>

        <div class="card-section">
          <span class="card-label">Message</span>
          <blockquote>${escapeHtml(r.message)}</blockquote>
        </div>

        <div class="card-section">
          <span class="card-label">Evaluation</span>
          <div class="card-eval-text">${escapeHtml(r.evaluation)}</div>
        </div>
      </div>
    `).join("");
  }

  document.getElementById("pageInfo").textContent = `Page ${currentPage} of ${totalPages} (${filteredData.length} records)`;
  document.getElementById("prevPage").disabled = currentPage <= 1;
  document.getElementById("nextPage").disabled = currentPage >= totalPages;
}

function renderByName() {
  const groups = {};
  filteredData.forEach(r => {
    if (!groups[r.subject]) groups[r.subject] = { count: 0, sum: 0, valid: 0, dates: [] };
    groups[r.subject].count++;
    if (typeof r.score === "number") {
      groups[r.subject].sum += r.score;
      groups[r.subject].valid++;
    }
    if (r.timestamp) groups[r.subject].dates.push(r.timestamp.slice(0, 10));
  });

  const rows = Object.entries(groups).map(([sub, g]) => {
    const rawAvg = g.valid ? (g.sum / g.valid) : 0;
    const weightedAvg = g.valid
      ? (g.sum + (GLOBAL_M * GLOBAL_C)) / (g.valid + GLOBAL_M)
      : 0;
    g.dates.sort();
    const range = g.dates.length ? `${g.dates[0]} to ${g.dates[g.dates.length - 1]}` : "-";
    return { sub, count: g.count, avg: weightedAvg, rawAvg, valid: g.valid, range };
  }).sort((a, b) => b.avg - a.avg);

  const container = document.getElementById("byNameBody");
  if (rows.length === 0) {
    container.innerHTML = `<div class="summary-card"><div class="summary-value">No matching records found.</div></div>`;
    return;
  }

  container.innerHTML = rows.map(r => `
    <div class="summary-card summary-row">
      <div class="summary-item">
        <span class="card-label">Subject</span>
        <div class="summary-value">
          <a href="#" class="subject-link" data-subject="${escapeHtml(r.sub)}"><strong>${escapeHtml(r.sub)}</strong></a>
        </div>
      </div>
      <div class="summary-item">
        <span class="card-label">Total Records</span>
        <div class="summary-value">${r.count}</div>
      </div>
      <div class="summary-item">
        <span class="card-label">Average Score</span>
        <div class="summary-value">
          <strong>${r.valid ? r.avg.toFixed(2) : "N/A"}</strong>
          ${r.valid ? `<br><small>(Raw: ${r.rawAvg.toFixed(2)})</small>` : ""}
        </div>
      </div>
      <div class="summary-item">
        <span class="card-label">Visual Rating</span>
        <div class="summary-value"><div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, r.avg * 10)}%"></div></div></div>
      </div>
      <div class="summary-item">
        <span class="card-label">Date Range</span>
        <div class="summary-value">${r.range}</div>
      </div>
    </div>
  `).join("");
}

function renderByMonth() {
  const groups = {};
  filteredData.forEach(r => {
    const m = (r.timestamp || "Unknown").slice(0, 7);
    if (!groups[m]) groups[m] = { count: 0, sum: 0, valid: 0 };
    groups[m].count++;
    if (typeof r.score === "number") {
      groups[m].sum += r.score;
      groups[m].valid++;
    }
  });

  const rows = Object.entries(groups).sort((a, b) => a[0].localeCompare(b[0]));
  const container = document.getElementById("byMonthBody");
  if (rows.length === 0) {
    container.innerHTML = `<div class="summary-card"><div class="summary-value">No matching records found.</div></div>`;
    return;
  }

  container.innerHTML = rows.map(([m, g]) => {
    const avg = g.valid ? (g.sum / g.valid) : 0;
    return `
      <div class="summary-card summary-row">
        <div class="summary-item">
          <span class="card-label">Month (YYYY-MM)</span>
          <div class="summary-value"><strong>${escapeHtml(m)}</strong></div>
        </div>
        <div class="summary-item">
          <span class="card-label">Total Records</span>
          <div class="summary-value">${g.count}</div>
        </div>
        <div class="summary-item">
          <span class="card-label">Average Score</span>
          <div class="summary-value"><strong>${g.valid ? avg.toFixed(2) : "N/A"}</strong></div>
        </div>
        <div class="summary-item">
          <span class="card-label">Visual Rating</span>
          <div class="summary-value"><div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, avg * 10)}%"></div></div></div>
        </div>
      </div>
    `;
  }).join("");
}

function renderTrend() {
  const groups = {};
  filteredData.forEach(r => {
    const m = (r.timestamp || "Unknown").slice(0, 7);
    const key = `${r.subject}|||${m}`;
    if (!groups[key]) groups[key] = { sub: r.subject, m, count: 0, sum: 0, valid: 0 };
    groups[key].count++;
    if (typeof r.score === "number") {
      groups[key].sum += r.score;
      groups[key].valid++;
    }
  });

  const rows = Object.values(groups).sort((a, b) => a.sub.localeCompare(b.sub) || a.m.localeCompare(b.m));
  const container = document.getElementById("trendBody");
  if (rows.length === 0) {
    container.innerHTML = `<div class="summary-card"><div class="summary-value">No matching records found.</div></div>`;
    return;
  }

  container.innerHTML = rows.map(g => {
    const rawAvg = g.valid ? (g.sum / g.valid) : 0;
    const weightedAvg = g.valid
      ? (g.sum + (GLOBAL_M * GLOBAL_C)) / (g.valid + GLOBAL_M)
      : 0;
    return `
      <div class="summary-card summary-row">
        <div class="summary-item">
          <span class="card-label">Subject</span>
          <div class="summary-value"><strong>${escapeHtml(g.sub)}</strong></div>
        </div>
        <div class="summary-item">
          <span class="card-label">Month</span>
          <div class="summary-value">${escapeHtml(g.m)}</div>
        </div>
        <div class="summary-item">
          <span class="card-label">Records</span>
          <div class="summary-value">${g.count}</div>
        </div>
        <div class="summary-item">
          <span class="card-label">Avg Score</span>
          <div class="summary-value">
            <strong>${g.valid ? weightedAvg.toFixed(2) : "N/A"}</strong>
            ${g.valid ? `<br><small>(Raw: ${rawAvg.toFixed(2)})</small>` : ""}
          </div>
        </div>
        <div class="summary-item">
          <span class="card-label">Trend Bar</span>
          <div class="summary-value"><div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, weightedAvg * 10)}%"></div></div></div>
        </div>
      </div>
    `;
  }).join("");
}

function changePage(delta) {
  currentPage += delta;
  renderRecords();
}

function switchTab(tabId, btn) {
  document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
  document.querySelectorAll(".panel").forEach(p => p.classList.remove("active"));
  btn.classList.add("active");
  document.getElementById("tab-" + tabId).classList.add("active");
}

function resetFilters() {
  ["filterSubject", "filterAuthor", "filterStart", "filterEnd", "filterMinScore", "filterMaxScore", "filterKeyword"]
    .forEach(id => document.getElementById(id).value = "");
  document.getElementById("sortBy").value = "id_asc";
  currentPage = 1;
  applyFilters();
}

document.addEventListener("DOMContentLoaded", init);

