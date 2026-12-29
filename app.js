/* =========================================================
   Anne of Green Gables — CSAT Bridge Reader
   ========================================================= */

const STORAGE_KEYS = {
  STATE: "aogg-reader-state-v1",
  VOCAB: "aogg-reader-vocab-v1",
  SCHEME: "aogg-color-scheme",
  PAPER: "aogg-paper",
};

const state = {
  manifest: null,
  currentChapter: 1,
  chapterData: null,
  mode: "en", // 'en' | 'both' | 'focus'
  focusIndex: 0,
  completedChapters: new Set(),
  fontSize: 19,
  showHighlights: true,
  accent: "en-US",
  rate: 1.0,
  savedVocab: {}, // key -> { word, lemma, pos, meaning, level, tip, chapter }
  ttsActive: false,
  ttsPaused: false,
  ttsParaIdx: 0,
  activePopoverVocab: null,
  flashIndex: 0,
  flashFlipped: false,
};

function totalChapters() {
  return state.manifest?.total_chapters || 38;
}

// ---------- DOM helpers ----------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function showToast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => { el.hidden = true; }, 2200);
}

// ---------- Persistence ----------
function loadSavedState() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEYS.STATE) || "{}");
    if (raw.currentChapter) state.currentChapter = Number(raw.currentChapter);
    if (raw.mode) state.mode = raw.mode;
    if (Array.isArray(raw.completedChapters)) {
      state.completedChapters = new Set(raw.completedChapters.map(Number));
    }
    if (raw.fontSize) state.fontSize = Number(raw.fontSize);
    if (typeof raw.showHighlights === "boolean") state.showHighlights = raw.showHighlights;
    if (raw.accent) state.accent = raw.accent;
    if (raw.rate) state.rate = Number(raw.rate);
  } catch (_) {}

  try {
    state.savedVocab = JSON.parse(localStorage.getItem(STORAGE_KEYS.VOCAB) || "{}");
  } catch (_) {
    state.savedVocab = {};
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEYS.STATE, JSON.stringify({
      currentChapter: state.currentChapter,
      mode: state.mode,
      completedChapters: Array.from(state.completedChapters).sort((a, b) => a - b),
      fontSize: state.fontSize,
      showHighlights: state.showHighlights,
      accent: state.accent,
      rate: state.rate,
    }));
  } catch (_) {}
}

function saveVocabStore() {
  try {
    localStorage.setItem(STORAGE_KEYS.VOCAB, JSON.stringify(state.savedVocab));
  } catch (_) {}
  updateVocabBadge();
}

function updateVocabBadge() {
  const count = Object.keys(state.savedVocab).length;
  const dot = $("#vocab-count");
  dot.textContent = count;
  dot.hidden = count === 0;
  $("#saved-tab-count").textContent = count;
}

// ---------- Scroll Progress Fallback (Modern Web Guidance) ----------
function initScrollProgressFallback() {
  if (!CSS.supports("animation-timeline", "scroll()")) {
    const progress = $("#scroll-progress");
    const update = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const pct = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      progress.style.transform = `scaleX(${pct})`;
    };
    window.addEventListener("scroll", update, { passive: true });
    update();
  }
}

// ---------- Dialog closedby="any" Safari Fallback ----------
function initDialogLightDismissFallback() {
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const outside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dialog of $$('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e, dialog); });
      dialog.addEventListener("pointerup", (e) => {
        if (pressedOutside && outside(e, dialog)) dialog.close();
      });
    }
  }
}

// ---------- Navigation Drawer (Scroll-Snap <dialog>) ----------
function initDrawer() {
  const drawer = $("#chapter-drawer");
  const openBtn = $("#drawer-open");
  const pillBtn = $("#chapter-pill");
  const scroller = drawer.querySelector(".Drawer-scroller");
  const sheet = drawer.querySelector(".Drawer-sheet");
  const closeBtn = $("#drawer-close");

  let hasSettledOpen = false;

  async function openDrawer() {
    hasSettledOpen = false;
    renderDrawerList($("#drawer-search").value);
    drawer.showModal();
    if (!CSS.supports("scroll-initial-target", "nearest")) {
      scroller.scrollTo({ left: scroller.offsetWidth, behavior: "instant" });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    scroller.scrollTo({ left: 0, behavior: "auto" });
    setTimeout(() => { hasSettledOpen = true; }, 450);
  }

  function closeDrawer() {
    hasSettledOpen = true;
    scroller.scrollTo({ left: scroller.offsetWidth, behavior: "auto" });
    // Safety fallback in case scroll-snap / observer does not fire in an embedded WebView
    setTimeout(() => {
      if (drawer.open && scroller.scrollLeft >= sheet.offsetWidth * 0.7) {
        drawer.close();
        openBtn.setAttribute("aria-expanded", "false");
      }
    }, 450);
  }

  if (!CSS.supports("animation-timeline", "scroll()")) {
    scroller.addEventListener("scroll", () => {
      const w = sheet.offsetWidth || 300;
      const ratio = Math.max(0, Math.min(1, 1 - scroller.scrollLeft / w));
      drawer.style.setProperty("--drawer-backdrop", ratio);
    });
  }

  const visibleThreshold = Math.min(0.02, 1 / Math.max(320, window.innerWidth));
  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      if (entry.intersectionRatio < visibleThreshold && drawer.open && hasSettledOpen) {
        drawer.close();
        openBtn.setAttribute("aria-expanded", "false");
      }
      if (entry.intersectionRatio >= 0.95) {
        hasSettledOpen = true;
        openBtn.setAttribute("aria-expanded", "true");
      }
    },
    { root: drawer, threshold: [visibleThreshold, 0.95] }
  );
  observer.observe(sheet);

  openBtn.addEventListener("click", openDrawer);
  pillBtn.addEventListener("click", openDrawer);
  closeBtn.addEventListener("click", closeDrawer);
  drawer.addEventListener("click", (e) => {
    if (!sheet.contains(e.target)) closeDrawer();
  });
  drawer.addEventListener("cancel", (e) => {
    if (e.cancelable) {
      e.preventDefault();
      closeDrawer();
    }
  });

  $("#drawer-search").addEventListener("input", (e) => renderDrawerList(e.target.value));
  window._closeDrawer = closeDrawer;
}

function renderDrawerList(filter = "") {
  const list = $("#drawer-list");
  const q = filter.trim().toLowerCase();
  const chapters = state.manifest?.chapters || [];
  const doneCount = state.completedChapters.size;
  const pct = Math.round((doneCount / totalChapters()) * 100);
  $("#drawer-progress-text").textContent = `${doneCount} / ${totalChapters()}장 완독 (${pct}%)`;
  $("#drawer-progress-fill").style.width = `${pct}%`;

  list.innerHTML = "";
  for (let n = 1; n <= totalChapters(); n++) {
    const info = chapters.find((c) => c.chapter === n);
    const ready = Boolean(info && info.ready);
    const titleKo = info?.title_ko || `제 ${n}장`;
    const titleEn = info?.title_en || (ready ? `Chapter ${n}` : "변환 대기 중...");
    if (q) {
      const hay = `${n} ch${n} ${titleKo} ${titleEn}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "drawer-item-btn" + (n === state.currentChapter ? " current" : "");
    btn.disabled = !ready;
    const isDone = state.completedChapters.has(n);
    btn.innerHTML = `
      <span class="drawer-ch-num">${String(n).padStart(2, "0")}</span>
      <span class="drawer-ch-info">
        <span class="drawer-ch-ko">${escapeHtml(titleKo)}</span>
        <span class="drawer-ch-en">${escapeHtml(titleEn)}</span>
      </span>
      <span class="drawer-ch-status">${isDone ? "✅" : (ready ? "" : "⏳")}</span>
    `;
    btn.addEventListener("click", () => {
      if (!ready) return;
      loadChapter(n);
      if (window._closeDrawer) window._closeDrawer();
    });
    li.appendChild(btn);
    list.appendChild(li);
  }
}

// ---------- Data Loading (supports both HTTP server and single-file offline bundle) ----------
let _offlineBundle = null;
function getOfflineBundle() {
  if (_offlineBundle !== null) return _offlineBundle;
  const el = document.getElementById("aogg-bundle-data");
  if (!el) {
    _offlineBundle = false;
    return false;
  }
  try {
    _offlineBundle = JSON.parse(el.textContent);
  } catch (e) {
    console.error("Failed to parse offline bundle", e);
    _offlineBundle = false;
  }
  return _offlineBundle;
}

async function fetchManifest() {
  const bundle = getOfflineBundle();
  if (bundle && bundle.manifest) {
    state.manifest = bundle.manifest;
    $("#build-banner").hidden = true;
    return state.manifest;
  }
  const res = await fetch(`data/manifest.json?t=${Date.now()}`);
  if (!res.ok) throw new Error("manifest load failed");
  state.manifest = await res.json();
  const readyCount = (state.manifest.chapters || []).filter((c) => c.ready).length;
  const banner = $("#build-banner");
  if (readyCount < totalChapters()) {
    banner.hidden = false;
    $("#build-banner-text").textContent = `전권 변환 진행 중: ${readyCount} / ${totalChapters()}장 준비 완료 (준비된 챕터부터 바로 읽을 수 있어요!)`;
  } else {
    banner.hidden = true;
  }
  return state.manifest;
}

async function loadChapter(num, skipScroll = false) {
  stopTTS();
  state.currentChapter = num;
  state.focusIndex = 0;
  saveState();

  const body = $("#chapter-body");
  body.innerHTML = `<div class="loading-card">Chapter ${num} 불러오는 중...</div>`;
  $("#quiz-section").hidden = true;

  const bundle = getOfflineBundle();
  if (bundle && bundle.chapters && bundle.chapters[String(num)]) {
    const data = bundle.chapters[String(num)];
    state.chapterData = data;
    renderChapter(data);
    if (!skipScroll) window.scrollTo({ top: 0, behavior: "instant" });
    return;
  }

  const chFile = `data/chapters/ch${String(num).padStart(2, "0")}.json?t=${Date.now()}`;
  try {
    const res = await fetch(chFile);
    if (!res.ok) throw new Error("아직 준비 중인 챕터입니다.");
    const data = await res.json();
    state.chapterData = data;
    renderChapter(data);
    if (!skipScroll) window.scrollTo({ top: 0, behavior: "instant" });
  } catch (err) {
    body.innerHTML = `
      <div class="loading-card">
        <p><strong>Chapter ${num}</strong>은 아직 변환 중이에요 ⏳</p>
        <p style="font-size:13px;margin-top:6px;">목차에서 이미 완성된 챕터를 골라 먼저 읽어보세요!</p>
      </div>
    `;
  }
}

// ---------- Rendering Chapter ----------
function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInteractiveEnglish(text, vocabList) {
  const container = document.createDocumentFragment();
  if (!vocabList || vocabList.length === 0) {
    appendPlainWords(container, text);
    return container;
  }

  // Sort longest words first so multi-word phrases match before single words
  const sorted = [...vocabList]
    .filter((v) => v && v.word)
    .sort((a, b) => b.word.length - a.word.length);

  // Find non-overlapping matches (universal word-boundary check without regex lookbehind for older Safari)
  const matches = [];
  const isLetter = (ch) => Boolean(ch && /[A-Za-z]/.test(ch));

  for (const v of sorted) {
    const escaped = v.word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(escaped, "gi");
    let m;
    while ((m = regex.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isLetter(text[start - 1]) || isLetter(text[end])) continue;
      const overlaps = matches.some((x) => !(end <= x.start || start >= x.end));
      if (!overlaps) {
        matches.push({ start, end, matched: m[0], vocab: v });
      }
    }
  }
  matches.sort((a, b) => a.start - b.start);

  let cursor = 0;
  for (const m of matches) {
    if (m.start > cursor) {
      appendPlainWords(container, text.slice(cursor, m.start));
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "vocab-hit";
    btn.textContent = m.matched;
    btn.dataset.level = m.vocab.level || "고1핵심";
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openWordPopover(btn, m.vocab);
    });
    container.appendChild(btn);
    cursor = m.end;
  }
  if (cursor < text.length) {
    appendPlainWords(container, text.slice(cursor));
  }
  return container;
}

function appendPlainWords(parent, text) {
  // Tokenize so any English word can be tapped for pronunciation / dictionary lookup
  const parts = text.split(/([A-Za-z]+(?:['’][A-Za-z]+)?)/g);
  for (const part of parts) {
    if (!part) continue;
    if (/^[A-Za-z]/.test(part) && part.length >= 2) {
      const span = document.createElement("span");
      span.className = "plain-word";
      span.textContent = part;
      span.addEventListener("click", (e) => {
        e.stopPropagation();
        openWordPopover(span, {
          word: part,
          lemma: part.toLowerCase(),
          pos: "단어",
          level: "빠른조회",
          meaning: "발음을 듣거나 네이버 사전에서 바로 뜻을 확인해 보세요.",
          tip: "",
          isPlain: true,
        });
      });
      parent.appendChild(span);
    } else {
      parent.appendChild(document.createTextNode(part));
    }
  }
}

function renderChapter(data) {
  const n = data.chapter;
  const wordTotal = data.paragraphs.reduce((acc, p) => acc + (p.en?.split(/\s+/).length || 0), 0);
  const estMin = Math.max(2, Math.round(wordTotal / 170));

  $("#pill-num").textContent = `CH ${n}`;
  $("#pill-title").textContent = data.title_ko || `제 ${n}장`;
  $("#chapter-tag").textContent = `CHAPTER ${n} OF ${totalChapters()}`;
  $("#chapter-est").textContent = `약 ${estMin}분 · ${wordTotal.toLocaleString()}단어`;
  $("#chapter-title-en").textContent = data.title_en || `Chapter ${n}`;
  $("#chapter-title-ko").textContent = data.title_ko || `제 ${n}장`;
  $("#chapter-summary-ko").textContent = data.summary_ko || "";

  updateCompletionUI();
  renderParagraphs(data);
  renderChapterVocabList(data);
  renderQuiz(data);
  updateChapterNavButtons(n);
}

function renderParagraphs(data) {
  const body = $("#chapter-body");
  body.innerHTML = "";
  body.classList.toggle("no-highlights", !state.showHighlights);

  const paras = data.paragraphs || [];
  const isFocus = state.mode === "focus";
  const chunkSize = 2; // 2 paragraphs per focus card (ADHD friendly!)
  const totalChunks = Math.max(1, Math.ceil(paras.length / chunkSize));
  if (state.focusIndex >= totalChunks) state.focusIndex = totalChunks - 1;

  $("#focus-nav-top").hidden = !isFocus;
  $("#focus-nav-bottom").hidden = !isFocus;

  let startIdx = 0;
  let endIdx = paras.length;
  if (isFocus) {
    startIdx = state.focusIndex * chunkSize;
    endIdx = Math.min(paras.length, startIdx + chunkSize);
    $("#focus-counter").textContent = `${state.focusIndex + 1} / ${totalChunks} 구간`;
    $("#focus-progress-fill").style.width = `${Math.round(((state.focusIndex + 1) / totalChunks) * 100)}%`;
    $("#focus-prev").disabled = state.focusIndex === 0;
    $("#focus-next").textContent = state.focusIndex === totalChunks - 1 ? "퀴즈로 내려가기 ↓" : "다음 구간 →";
  }

  for (let i = startIdx; i < endIdx; i++) {
    const p = paras[i];
    const card = document.createElement("div");
    card.className = "para-card" + (isFocus ? " focus-card" : "");
    card.dataset.paraIdx = String(i);

    const top = document.createElement("div");
    top.className = "para-top";

    const enEl = document.createElement("p");
    enEl.className = "para-en";
    enEl.appendChild(renderInteractiveEnglish(p.en || "", p.vocab || []));

    const tools = document.createElement("div");
    tools.className = "para-tools";

    const koEl = document.createElement("p");
    koEl.className = "para-ko";
    koEl.textContent = p.ko || "";
    koEl.hidden = state.mode !== "both";

    const koBtn = document.createElement("button");
    koBtn.type = "button";
    koBtn.className = "mini-pill-btn" + (state.mode === "both" ? " active" : "");
    koBtn.textContent = "한";
    koBtn.title = "이 문단 한글 해석 보기/숨기기";
    koBtn.addEventListener("click", () => {
      koEl.hidden = !koEl.hidden;
      koBtn.classList.toggle("active", !koEl.hidden);
    });

    const speakBtn = document.createElement("button");
    speakBtn.type = "button";
    speakBtn.className = "mini-pill-btn";
    speakBtn.textContent = "🔊";
    speakBtn.title = "이 문단 발음 듣기";
    speakBtn.addEventListener("click", () => speakSingleText(p.en || "", card));

    tools.appendChild(koBtn);
    tools.appendChild(speakBtn);
    top.appendChild(enEl);
    top.appendChild(tools);
    card.appendChild(top);
    card.appendChild(koEl);
    body.appendChild(card);
  }
}

function renderChapterVocabList(data) {
  const seen = new Map();
  for (const p of data.paragraphs || []) {
    for (const v of p.vocab || []) {
      const key = (v.lemma || v.word || "").toLowerCase();
      if (key && !seen.has(key)) seen.set(key, v);
    }
  }
  const items = Array.from(seen.values());
  $("#chapter-vocab-total").textContent = `${items.length}개`;
  const grid = $("#chapter-vocab-list");
  grid.innerHTML = "";

  for (const v of items) {
    const key = (v.lemma || v.word).toLowerCase();
    const isSaved = Boolean(state.savedVocab[key]);
    const el = document.createElement("div");
    el.className = "cv-item";
    el.innerHTML = `
      <div class="cv-top">
        <span class="cv-word">${escapeHtml(v.word)}</span>
        <span class="wp-level" data-level="${escapeHtml(v.level || "고1핵심")}">${escapeHtml(v.level || "고1핵심")}</span>
      </div>
      <div class="cv-meaning">${escapeHtml(v.pos ? `[${v.pos}] ` : "")}${escapeHtml(v.meaning)}</div>
      ${v.tip ? `<div class="cv-tip">💡 ${escapeHtml(v.tip)}</div>` : ""}
      <div style="display:flex;gap:6px;margin-top:4px;">
        <button type="button" class="text-btn cv-speak">🔊</button>
        <button type="button" class="text-btn cv-save">${isSaved ? "★ 저장됨" : "☆ 저장"}</button>
      </div>
    `;
    el.querySelector(".cv-speak").addEventListener("click", () => speakWord(v.word));
    const saveBtn = el.querySelector(".cv-save");
    saveBtn.addEventListener("click", () => {
      toggleSaveVocab(v);
      saveBtn.textContent = state.savedVocab[key] ? "★ 저장됨" : "☆ 저장";
    });
    grid.appendChild(el);
  }
}

function renderQuiz(data) {
  const section = $("#quiz-section");
  const container = $("#quiz-cards");
  const quiz = data.quiz || [];
  if (!quiz.length) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  container.innerHTML = "";

  quiz.forEach((q, idx) => {
    const card = document.createElement("div");
    card.className = "quiz-card";
    const qEl = document.createElement("p");
    qEl.className = "quiz-q";
    qEl.textContent = `Q${idx + 1}. ${q.question}`;
    card.appendChild(qEl);

    const optsWrap = document.createElement("div");
    optsWrap.className = "quiz-options";
    const expEl = document.createElement("p");
    expEl.className = "quiz-explain";
    expEl.hidden = true;

    (q.options || []).forEach((optText, oIdx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quiz-opt";
      btn.textContent = optText;
      btn.addEventListener("click", () => {
        const allBtns = Array.from(optsWrap.querySelectorAll("button"));
        allBtns.forEach((b, bi) => {
          b.disabled = true;
          if (bi === q.answer) b.classList.add("correct");
        });
        if (oIdx === q.answer) {
          btn.classList.add("correct");
          expEl.textContent = `정답! ${q.explanation || ""}`;
        } else {
          btn.classList.add("wrong");
          expEl.textContent = `아깝다! ${q.explanation || ""}`;
        }
        expEl.hidden = false;
      });
      optsWrap.appendChild(btn);
    });

    card.appendChild(optsWrap);
    card.appendChild(expEl);
    container.appendChild(card);
  });
}

function updateCompletionUI() {
  const done = state.completedChapters.has(state.currentChapter);
  $("#chapter-done-badge").hidden = !done;
  const btn = $("#btn-mark-done");
  btn.classList.toggle("done", done);
  $("#mark-done-text").textContent = done
    ? `✅ Chapter ${state.currentChapter} 완독 완료! (총 ${state.completedChapters.size}/${totalChapters()}장)`
    : `🎉 Chapter ${state.currentChapter} 완독 체크하기`;
}

function updateChapterNavButtons(n) {
  const chapters = state.manifest?.chapters || [];
  const prevReady = n > 1 && chapters.find((c) => c.chapter === n - 1)?.ready;
  const nextReady = n < totalChapters() && chapters.find((c) => c.chapter === n + 1)?.ready;
  $("#btn-prev-chapter").disabled = !prevReady;
  $("#btn-next-chapter").disabled = !nextReady;
  $("#btn-next-chapter").textContent = n < totalChapters()
    ? (nextReady ? `다음 장 (Ch ${n + 1}) →` : `Ch ${n + 1} 변환 중...`)
    : "전권 완독 🎉";
}

// ---------- Word Popover ----------
function openWordPopover(anchorEl, vocab) {
  const pop = $("#word-popover");
  state.activePopoverVocab = vocab;

  $("#wp-word").textContent = vocab.word;
  $("#wp-pos").textContent = vocab.pos || "단어";
  const lvl = $("#wp-level");
  lvl.textContent = vocab.level || "고1핵심";
  lvl.dataset.level = vocab.level || "고1핵심";

  const lemmaEl = $("#wp-lemma");
  if (vocab.lemma && vocab.lemma.toLowerCase() !== vocab.word.toLowerCase()) {
    lemmaEl.textContent = `기본형: ${vocab.lemma}`;
    lemmaEl.hidden = false;
  } else {
    lemmaEl.hidden = true;
  }

  $("#wp-meaning").textContent = vocab.meaning || "";
  const tipEl = $("#wp-tip");
  if (vocab.tip) {
    tipEl.textContent = `💡 ${vocab.tip}`;
    tipEl.hidden = false;
  } else {
    tipEl.hidden = true;
  }

  const lookupWord = encodeURIComponent((vocab.lemma || vocab.word).toLowerCase());
  $("#wp-naver").href = `https://en.dict.naver.com/#/search?query=${lookupWord}`;

  updatePopoverSaveBtn();

  // Position cleanly near anchor without overflowing viewport
  if (typeof pop.showPopover === "function") {
    try { pop.showPopover(); } catch (_) {}
  } else {
    pop.classList.add(":popover-open");
  }

  const rect = anchorEl.getBoundingClientRect();
  const popW = pop.offsetWidth || 320;
  const popH = pop.offsetHeight || 190;
  const margin = 12;

  let left = rect.left + rect.width / 2 - popW / 2;
  left = Math.max(margin, Math.min(window.innerWidth - popW - margin, left));

  let top = rect.bottom + 10;
  if (top + popH > window.innerHeight - margin) {
    top = Math.max(margin, rect.top - popH - 10);
  }
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}

function closeWordPopover() {
  const pop = $("#word-popover");
  if (typeof pop.hidePopover === "function") {
    try { pop.hidePopover(); } catch (_) {}
  } else {
    pop.classList.remove(":popover-open");
  }
}

function updatePopoverSaveBtn() {
  const v = state.activePopoverVocab;
  const btn = $("#wp-save");
  if (!v) return;
  const key = (v.lemma || v.word).toLowerCase();
  const isSaved = Boolean(state.savedVocab[key]);
  btn.classList.toggle("saved", isSaved);
  btn.textContent = isSaved ? "★ 단어장에 저장됨" : "⭐ 단어장 저장";
}

function toggleSaveVocab(v) {
  const key = (v.lemma || v.word).toLowerCase();
  if (state.savedVocab[key]) {
    delete state.savedVocab[key];
    showToast(`'${v.word}' 단어장에서 뺐어요`);
  } else {
    state.savedVocab[key] = {
      word: v.word,
      lemma: v.lemma || v.word,
      pos: v.pos || "",
      meaning: v.isPlain ? "(직접 저장한 단어)" : (v.meaning || ""),
      level: v.level || "고1핵심",
      tip: v.tip || "",
      chapter: state.currentChapter,
    };
    showToast(`⭐ '${v.word}' 단어장에 저장!`);
  }
  saveVocabStore();
  updatePopoverSaveBtn();
}

// ---------- Speech Synthesis (TTS) ----------
function getPreferredVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const prefix = state.accent;
  return (
    voices.find((v) => v.lang === prefix && /Samantha|Daniel|Karen|Google|Natural/i.test(v.name)) ||
    voices.find((v) => v.lang === prefix) ||
    voices.find((v) => v.lang.startsWith("en"))
  );
}

function speakWord(text) {
  if (!("speechSynthesis" in window)) return showToast("이 브라우저는 음성 읽기를 지원하지 않아요.");
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = state.accent;
  u.rate = 0.92;
  const voice = getPreferredVoice();
  if (voice) u.voice = voice;
  window.speechSynthesis.speak(u);
}

function speakSingleText(text, cardEl) {
  stopTTS();
  if (!("speechSynthesis" in window)) return showToast("음성 읽기 미지원 브라우저예요.");
  const u = new SpeechSynthesisUtterance(text);
  u.lang = state.accent;
  u.rate = state.rate;
  const voice = getPreferredVoice();
  if (voice) u.voice = voice;
  cardEl.classList.add("speaking");
  u.onend = u.onerror = () => cardEl.classList.remove("speaking");
  window.speechSynthesis.speak(u);
}

function startChapterTTS(startIdx = 0) {
  if (!("speechSynthesis" in window) || !state.chapterData) return;
  window.speechSynthesis.cancel();
  state.ttsActive = true;
  state.ttsPaused = false;
  state.ttsParaIdx = startIdx;
  $("#tts-bar").hidden = false;
  $("#btn-tts").classList.add("active");
  $("#tts-play-toggle").textContent = "일시정지";
  speakNextParagraph();
}

function speakNextParagraph() {
  if (!state.ttsActive || !state.chapterData) return;
  const paras = state.chapterData.paragraphs || [];
  $$(".para-card.speaking").forEach((el) => el.classList.remove("speaking"));

  if (state.ttsParaIdx >= paras.length) {
    stopTTS();
    showToast("챕터 오디오 읽기 완료!");
    return;
  }

  const idx = state.ttsParaIdx;
  $("#tts-status").textContent = `${idx + 1} / ${paras.length} 문단 읽는 중`;
  const card = $(`.para-card[data-para-idx="${idx}"]`);
  if (card) {
    card.classList.add("speaking");
    card.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const u = new SpeechSynthesisUtterance(paras[idx].en || "");
  u.lang = state.accent;
  u.rate = state.rate;
  const voice = getPreferredVoice();
  if (voice) u.voice = voice;
  u.onend = () => {
    if (!state.ttsActive) return;
    state.ttsParaIdx++;
    speakNextParagraph();
  };
  u.onerror = () => stopTTS();
  window.speechSynthesis.speak(u);
}

function stopTTS() {
  if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  state.ttsActive = false;
  state.ttsPaused = false;
  $("#tts-bar").hidden = true;
  $("#btn-tts").classList.remove("active");
  $$(".para-card.speaking").forEach((el) => el.classList.remove("speaking"));
}

// ---------- Wordbook & Flashcard Modal ----------
function renderWordbookModal() {
  const entries = Object.values(state.savedVocab);
  const listEl = $("#saved-vocab-list");
  listEl.innerHTML = "";

  if (!entries.length) {
    listEl.innerHTML = `
      <div class="empty-state">
        아직 저장한 단어가 없어요.<br>
        본문에서 밑줄 친 단어를 눌러 <strong>⭐ 단어장 저장</strong>을 눌러보세요!
      </div>
    `;
  } else {
    for (const v of entries) {
      const key = (v.lemma || v.word).toLowerCase();
      const row = document.createElement("div");
      row.className = "saved-word-row";
      row.innerHTML = `
        <div class="saved-word-main">
          <div>
            <strong>${escapeHtml(v.word)}</strong>
            <span class="wp-pos">${escapeHtml(v.pos || "")}</span>
            <span class="wp-level" data-level="${escapeHtml(v.level || "고1핵심")}">Ch ${v.chapter || "?"}</span>
          </div>
          <div class="saved-word-mean">${escapeHtml(v.meaning)}</div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0;">
          <button type="button" class="mini-pill-btn wb-speak" title="발음">🔊</button>
          <button type="button" class="mini-pill-btn wb-del" title="삭제">✕</button>
        </div>
      `;
      row.querySelector(".wb-speak").addEventListener("click", () => speakWord(v.word));
      row.querySelector(".wb-del").addEventListener("click", () => {
        delete state.savedVocab[key];
        saveVocabStore();
        renderWordbookModal();
      });
      listEl.appendChild(row);
    }
  }
  renderFlashcard();
}

function renderFlashcard() {
  const area = $("#flashcard-area");
  const entries = Object.values(state.savedVocab);
  if (!entries.length) {
    area.innerHTML = `<div class="empty-state">단어장에 단어를 1개 이상 저장하면 플래시카드 복습이 열려요!</div>`;
    return;
  }
  if (state.flashIndex >= entries.length) state.flashIndex = 0;
  const cur = entries[state.flashIndex];

  area.innerHTML = `
    <div style="text-align:center;font-size:12.5px;color:var(--text-muted);margin-bottom:10px;">
      ${state.flashIndex + 1} / ${entries.length} · 카드를 눌러 뜻을 확인하세요
    </div>
    <div class="flashcard-box" id="flashcard-box" tabindex="0">
      <div class="flashcard-word">${escapeHtml(cur.word)}</div>
      <div class="wp-pos">${escapeHtml(cur.pos || "단어")} · Ch ${cur.chapter || "?"}</div>
      ${state.flashFlipped
        ? `<div class="flashcard-answer">${escapeHtml(cur.meaning)}</div>
           ${cur.tip ? `<div style="font-size:13px;color:var(--text-secondary);">💡 ${escapeHtml(cur.tip)}</div>` : ""}`
        : `<div style="font-size:13.5px;color:var(--text-muted);margin-top:8px;">탭해서 뜻 뒤집기 👆</div>`
      }
    </div>
    <div class="flashcard-controls">
      <button type="button" class="btn-secondary small" id="fc-speak">🔊 발음</button>
      <button type="button" class="btn-secondary small" id="fc-prev">← 이전</button>
      <button type="button" class="btn-primary small" id="fc-next">다음 단어 →</button>
    </div>
  `;

  $("#flashcard-box").addEventListener("click", () => {
    state.flashFlipped = !state.flashFlipped;
    renderFlashcard();
  });
  $("#fc-speak").addEventListener("click", () => speakWord(cur.word));
  $("#fc-prev").addEventListener("click", () => {
    state.flashIndex = (state.flashIndex - 1 + entries.length) % entries.length;
    state.flashFlipped = false;
    renderFlashcard();
  });
  $("#fc-next").addEventListener("click", () => {
    state.flashIndex = (state.flashIndex + 1) % entries.length;
    state.flashFlipped = false;
    renderFlashcard();
  });
}

// ---------- Settings & Theme ----------
function applySettingsUI() {
  document.documentElement.style.setProperty("--reader-font-size", `${state.fontSize}px`);
  $("#font-size-range").value = state.fontSize;
  $("#font-size-val").textContent = `${state.fontSize}px`;
  $("#toggle-highlights").checked = state.showHighlights;
  $("#tts-rate").value = String(state.rate);

  const scheme = document.querySelector('meta[name="color-scheme"]').content || "light dark";
  $$("#theme-control button").forEach((b) => b.classList.toggle("active", b.dataset.scheme === scheme));

  const paper = document.documentElement.dataset.paper || "cream";
  $$("#paper-control button").forEach((b) => b.classList.toggle("active", b.dataset.paper === paper));

  $$("#accent-control button").forEach((b) => b.classList.toggle("active", b.dataset.accent === state.accent));

  $$(".mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === state.mode));
}

function setColorScheme(scheme) {
  document.querySelector('meta[name="color-scheme"]').content = scheme;
  if (scheme === "dark" || scheme === "light") {
    document.documentElement.dataset.theme = scheme;
  } else {
    delete document.documentElement.dataset.theme;
  }
  try {
    if (scheme === "light dark") localStorage.removeItem(STORAGE_KEYS.SCHEME);
    else localStorage.setItem(STORAGE_KEYS.SCHEME, scheme);
  } catch (_) {}
  applySettingsUI();
}

// ---------- Wire up events ----------
function wireEvents() {
  // Reading mode toggles (desktop + mobile)
  $$(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mode = btn.dataset.mode;
      saveState();
      applySettingsUI();
      if (state.chapterData) renderParagraphs(state.chapterData);
    });
  });

  // Focus mode navigation
  $("#focus-prev").addEventListener("click", () => {
    if (state.focusIndex > 0) {
      state.focusIndex--;
      renderParagraphs(state.chapterData);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });
  $("#focus-next").addEventListener("click", () => {
    const total = Math.max(1, Math.ceil((state.chapterData?.paragraphs?.length || 1) / 2));
    if (state.focusIndex < total - 1) {
      state.focusIndex++;
      renderParagraphs(state.chapterData);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      $("#quiz-section").scrollIntoView({ behavior: "smooth" });
    }
  });

  // Chapter completion & nav
  $("#btn-mark-done").addEventListener("click", () => {
    if (state.completedChapters.has(state.currentChapter)) {
      state.completedChapters.delete(state.currentChapter);
      showToast(`Chapter ${state.currentChapter} 완독 체크를 해제했어요.`);
    } else {
      state.completedChapters.add(state.currentChapter);
      showToast(`🎉 Chapter ${state.currentChapter} 완독 완료! 멋져요!`);
    }
    saveState();
    updateCompletionUI();
  });

  $("#btn-prev-chapter").addEventListener("click", () => {
    if (state.currentChapter > 1) loadChapter(state.currentChapter - 1);
  });
  $("#btn-next-chapter").addEventListener("click", () => {
    if (state.currentChapter < totalChapters()) loadChapter(state.currentChapter + 1);
  });

  // Word popover controls
  $("#wp-close").addEventListener("click", closeWordPopover);
  document.addEventListener("click", (e) => {
    const pop = $("#word-popover");
    if (pop.classList.contains(":popover-open") && !pop.contains(e.target)) {
      closeWordPopover();
    }
  });
  $("#wp-speak").addEventListener("click", () => {
    if (state.activePopoverVocab) speakWord(state.activePopoverVocab.word);
  });
  $("#wp-save").addEventListener("click", () => {
    if (state.activePopoverVocab) toggleSaveVocab(state.activePopoverVocab);
  });

  // TTS controls
  $("#btn-tts").addEventListener("click", () => {
    if (state.ttsActive) stopTTS();
    else startChapterTTS(0);
  });
  $("#tts-stop").addEventListener("click", stopTTS);
  $("#tts-play-toggle").addEventListener("click", () => {
    if (!("speechSynthesis" in window)) return;
    if (state.ttsPaused) {
      window.speechSynthesis.resume();
      state.ttsPaused = false;
      $("#tts-play-toggle").textContent = "일시정지";
    } else {
      window.speechSynthesis.pause();
      state.ttsPaused = true;
      $("#tts-play-toggle").textContent = "계속 듣기";
    }
  });
  $("#tts-rate").addEventListener("change", (e) => {
    state.rate = Number(e.target.value);
    saveState();
    if (state.ttsActive) startChapterTTS(state.ttsParaIdx);
  });

  // Wordbook modal
  $("#btn-vocab").addEventListener("click", () => {
    renderWordbookModal();
    $("#vocab-modal").showModal();
  });
  $$(".tab-btn").forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.tab;
      $$(".tab-btn").forEach((t) => {
        t.classList.toggle("active", t === tab);
        t.setAttribute("aria-selected", String(t === tab));
      });
      $("#vocab-tab-saved").hidden = target !== "saved";
      $("#vocab-tab-flashcard").hidden = target !== "flashcard";
      if (target === "flashcard") renderFlashcard();
    });
  });

  // Settings modal
  $("#btn-settings").addEventListener("click", () => {
    applySettingsUI();
    $("#settings-modal").showModal();
  });
  $$("#theme-control button").forEach((b) => {
    b.addEventListener("click", () => setColorScheme(b.dataset.scheme));
  });
  $$("#paper-control button").forEach((b) => {
    b.addEventListener("click", () => {
      document.documentElement.dataset.paper = b.dataset.paper;
      try { localStorage.setItem(STORAGE_KEYS.PAPER, b.dataset.paper); } catch (_) {}
      applySettingsUI();
    });
  });
  $("#font-size-range").addEventListener("input", (e) => {
    state.fontSize = Number(e.target.value);
    saveState();
    applySettingsUI();
  });
  $("#toggle-highlights").addEventListener("change", (e) => {
    state.showHighlights = e.target.checked;
    saveState();
    $("#chapter-body").classList.toggle("no-highlights", !state.showHighlights);
  });
  $$("#accent-control button").forEach((b) => {
    b.addEventListener("click", () => {
      state.accent = b.dataset.accent;
      saveState();
      applySettingsUI();
      speakWord("Anne of Green Gables");
    });
  });

  $("#btn-export-data").addEventListener("click", () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      completedChapters: Array.from(state.completedChapters),
      savedVocab: state.savedVocab,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "anne-of-green-gables-reader-backup.json";
    a.click();
    showToast("진도와 단어장을 백업 파일로 저장했어요!");
  });

  $("#btn-reset-progress").addEventListener("click", () => {
    if (confirm("완독 체크 기록을 초기화할까요? (단어장은 유지됩니다)")) {
      state.completedChapters.clear();
      saveState();
      updateCompletionUI();
      showToast("완독 진도를 초기화했어요.");
    }
  });

  $("#btn-refresh-manifest").addEventListener("click", async () => {
    await fetchManifest();
    updateChapterNavButtons(state.currentChapter);
    showToast("최신 챕터 목록을 불러왔어요!");
  });

  // Sync color-scheme across tabs
  window.addEventListener("storage", (e) => {
    if (e.key === STORAGE_KEYS.SCHEME) {
      document.querySelector('meta[name="color-scheme"]').content = e.newValue || "light dark";
      applySettingsUI();
    }
  });
}

// ---------- Boot ----------
async function boot() {
  loadSavedState();
  applySettingsUI();
  updateVocabBadge();
  initScrollProgressFallback();
  initDialogLightDismissFallback();
  initDrawer();
  wireEvents();

  if ("speechSynthesis" in window) {
    window.speechSynthesis.getVoices();
  }

  try {
    await fetchManifest();
    const readyChapters = (state.manifest.chapters || []).filter((c) => c.ready);
    const target = readyChapters.some((c) => c.chapter === state.currentChapter)
      ? state.currentChapter
      : (readyChapters[0]?.chapter || 1);
    await loadChapter(target, true);
  } catch (err) {
    $("#chapter-body").innerHTML = `<div class="loading-card">데이터를 준비하는 중입니다. 잠시 후 새로고침해 주세요!</div>`;
  }
}

boot();
