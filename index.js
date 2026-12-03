let RAW_DATA = [];
let filteredData = [];
let currentPage = 1;
const PAGE_SIZE = 50;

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

async function init() {
  const statusEl = document.getElementById("dataStatus");

  document.getElementById("btnLock").addEventListener("click", () => {
    sessionStorage.removeItem("FEEDBACK_SECRET_KEY");
    location.reload();
  });

  if (typeof ENCRYPTED_DATA === "undefined") {
    statusEl.textContent = "Error: feedback_data.encrypted.js not found.";
    return;
  }

  let password = sessionStorage.getItem("FEEDBACK_SECRET_KEY");
  if (!password) {
    password = prompt("Paste your key from secret_key.txt to unlock report:");
    if (!password) {
      statusEl.textContent = "Locked (Click 'Lock / Unlock' to enter key)";
      return;
    }
  }

  try {
    statusEl.textContent = "Decrypting...";
    RAW_DATA = await decryptPayload(ENCRYPTED_DATA, password.trim());
    sessionStorage.setItem("FEEDBACK_SECRET_KEY", password.trim());
  } catch (err) {
    sessionStorage.removeItem("FEEDBACK_SECRET_KEY");
    statusEl.textContent = "Decryption failed: Invalid key.";
    alert("Wrong key! Click 'Lock / Unlock' and paste the exact key from secret_key.txt.");
    return;
  }

  statusEl.textContent = `Unlocked ${RAW_DATA.length.toLocaleString()} total records`;

  // Populate Subject and Author dropdowns
  const subjects = [...new Set(RAW_DATA.map(r => r.subject).filter(Boolean))].sort();
  const authors = [...new Set(RAW_DATA.map(r => r.author).filter(Boolean))].sort();

  const subSel = document.getElementById("filterSubject");
  subjects.forEach(s => subSel.add(new Option(s, s)));

  const authSel = document.getElementById("filterAuthor");
  authors.forEach(a => authSel.add(new Option(a, a)));

  // Attach filter & sort listeners
  ["filterSubject", "filterAuthor", "filterStart", "filterEnd", "filterMinScore", "filterMaxScore", "filterKeyword", "sortBy"]
    .forEach(id => document.getElementById(id).addEventListener("input", () => {
      currentPage = 1;
      applyFilters();
    }));

  document.getElementById("btnReset").addEventListener("click", resetFilters);
  document.getElementById("prevPage").addEventListener("click", () => changePage(-1));
  document.getElementById("nextPage").addEventListener("click", () => changePage(1));

  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab, btn));
  });

  applyFilters();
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
  const tbody = document.getElementById("recordsBody");
  const totalPages = Math.max(1, Math.ceil(filteredData.length / PAGE_SIZE));
  currentPage = Math.min(currentPage, totalPages);
  const start = (currentPage - 1) * PAGE_SIZE;
  const slice = filteredData.slice(start, start + PAGE_SIZE);

  tbody.innerHTML = slice.map(r => `
    <tr>
      <td><code>#${r.record_id}</code><br><small>${escapeHtml(r.chat_id)}</small></td>
      <td style="white-space:nowrap">${escapeHtml((r.timestamp || "").replace("T", " "))}</td>
      <td><strong>${escapeHtml(r.subject)}</strong></td>
      <td>${escapeHtml(r.author)}<br><small>${escapeHtml(r.user_id)}</small></td>
      <td>${scoreBadge(r.score)}</td>
      <td><blockquote>${escapeHtml(r.message)}</blockquote></td>
      <td class="eval-text">${escapeHtml(r.evaluation)}</td>
    </tr>
  `).join("");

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
    const avg = g.valid ? (g.sum / g.valid) : 0;
    g.dates.sort();
    const range = g.dates.length ? `${g.dates[0]} to ${g.dates[g.dates.length - 1]}` : "-";
    return { sub, count: g.count, avg, valid: g.valid, range };
  }).sort((a, b) => b.avg - a.avg);

  document.getElementById("byNameBody").innerHTML = rows.map(r => `
    <tr>
      <td><strong>${escapeHtml(r.sub)}</strong></td>
      <td>${r.count}</td>
      <td><strong>${r.valid ? r.avg.toFixed(2) : "N/A"}</strong></td>
      <td><div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, r.avg * 10)}%"></div></div></td>
      <td>${r.range}</td>
    </tr>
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
  document.getElementById("byMonthBody").innerHTML = rows.map(([m, g]) => {
    const avg = g.valid ? (g.sum / g.valid) : 0;
    return `
      <tr>
        <td><strong>${escapeHtml(m)}</strong></td>
        <td>${g.count}</td>
        <td><strong>${g.valid ? avg.toFixed(2) : "N/A"}</strong></td>
        <td><div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, avg * 10)}%"></div></div></td>
      </tr>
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
  document.getElementById("trendBody").innerHTML = rows.map(g => {
    const avg = g.valid ? (g.sum / g.valid) : 0;
    return `
      <tr>
        <td><strong>${escapeHtml(g.sub)}</strong></td>
        <td>${escapeHtml(g.m)}</td>
        <td>${g.count}</td>
        <td><strong>${g.valid ? avg.toFixed(2) : "N/A"}</strong></td>
        <td><div class="bar-bg"><div class="bar-fill" style="width:${Math.min(100, avg * 10)}%"></div></div></td>
      </tr>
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

