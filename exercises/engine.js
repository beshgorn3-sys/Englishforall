(function () {
  "use strict";

  var params = new URLSearchParams(window.location.search);
  var grade = String(params.get("grade") || "5").replace(/[^5-9]/g, "") || "5";
  var lessonParam = String(params.get("lesson") || "");
  var exerciseId = String(params.get("id") || ("g" + grade + "_ex"));
  var pageNumber = parseInt(params.get("page") || "0", 10) || 0;
  var customTitle = String(params.get("title") || "").trim();
  var initialMode = String(params.get("mode") || "mixed").trim();

  var GRADE_NAMES = { "5": "الصف الخامس", "6": "الصف السادس", "7": "الصف السابع", "8": "الصف الثامن", "9": "الصف التاسع" };

  var MODES = [
    { key: "mixed", label: "🏆 تحدّي شامل متنوّع (4 مراحل)", short: "تحدّي شامل" },
    { key: "mcq", label: "🔤 اختيار من متعدّد", short: "اختيار من متعدّد" },
    { key: "match", label: "🔗 توصيل الكلمات بمعانيها", short: "توصيل الكلمات" },
    { key: "memory", label: "🧠 بطاقات الذاكرة", short: "بطاقات الذاكرة" },
    { key: "scramble", label: "🔠 ترتيب الحروف", short: "ترتيب الحروف" },
    { key: "tf", label: "✅ صح أم خطأ ❌", short: "صح أم خطأ" }
  ];

  var STAGE_DEFS = [
    { key: "mcq", label: "1. اختيار من متعدّد" },
    { key: "match", label: "2. توصيل الكلمات" },
    { key: "scramble", label: "3. ترتيب الحروف" },
    { key: "tf", label: "4. صح أم خطأ" }
  ];

  var state = {
    pool: { title: "", mcq: [], words: [] },
    mode: "mixed",
    stages: [],
    stageIdx: 0,
    items: [],
    itemIdx: 0,
    totalUnits: 1,
    doneUnits: 0,
    score: 0,
    locked: false,
    finished: false,
    roundData: null,
    reported: false
  };

  function $(id) { return document.getElementById(id); }

  function shuffle(arr) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function speak(text) {
    try {
      if (!("speechSynthesis" in window) || !text) return;
      window.speechSynthesis.cancel();
      var u = new SpeechSynthesisUtterance(String(text));
      u.lang = "en-US";
      u.rate = 0.9;
      window.speechSynthesis.speak(u);
    } catch (e) { /* ignore */ }
  }

  function loadDataScript() {
    return new Promise(function (resolve, reject) {
      if (window.EXERCISE_PACKS && window.EXERCISE_PACKS[grade]) {
        resolve(window.EXERCISE_PACKS[grade]);
        return;
      }
      var s = document.createElement("script");
      s.src = "data/g" + grade + ".js";
      s.onload = function () {
        if (window.EXERCISE_PACKS && window.EXERCISE_PACKS[grade]) resolve(window.EXERCISE_PACKS[grade]);
        else reject(new Error("بيانات الصف غير متوفرة"));
      };
      s.onerror = function () { reject(new Error("تعذّر تحميل ملف بيانات الصف")); };
      document.head.appendChild(s);
    });
  }

  function buildPool(gradePacks) {
    var keys = lessonParam ? lessonParam.split(",").map(function (x) { return x.trim(); }).filter(Boolean) : [];
    keys = keys.filter(function (k) { return !!gradePacks[k]; });
    if (!keys.length) {
      keys = Object.keys(gradePacks).filter(function (k) { return k.indexOf("_unit_") !== -1; }).sort().slice(0, 3);
    }

    var mcqMap = {};
    var mcq = [];
    var wordSeenEn = {};
    var wordSeenAr = {};
    var words = [];
    var titles = [];

    keys.forEach(function (k) {
      var pk = gradePacks[k];
      if (pk.t && titles.indexOf(pk.t) === -1) titles.push(pk.t);
      (pk.q || []).forEach(function (row) {
        if (!row || row.length < 6) return;
        var qk = String(row[0]).toLowerCase();
        if (mcqMap[qk]) return;
        mcqMap[qk] = true;
        mcq.push(row);
      });
      (pk.w || []).forEach(function (pair) {
        if (!pair || pair.length < 2) return;
        var en = String(pair[0] || "").trim().toLowerCase();
        var ar = String(pair[1] || "").trim();
        if (!/^[a-z]{3,12}$/.test(en) || !ar) return;
        if (wordSeenEn[en] || wordSeenAr[ar]) return;
        wordSeenEn[en] = true;
        wordSeenAr[ar] = true;
        words.push([en, ar]);
      });
    });

    var title = customTitle || (keys.length === 1 ? cleanPackTitle(titles[0]) : "مراجعة شاملة — " + keys.length + " وحدات من الكتاب");
    return { title: title, mcq: mcq, words: shuffle(words), allAr: Object.keys(wordSeenAr) };
  }

  function cleanPackTitle(t) {
    var s = String(t || "").replace(/^كتاب الأنشطة\s*[—:-]\s*/, "").replace(/^الوحدة\s*\d+\s*(—|:|-)\s*/, "");
    return s.replace(" | ", " — ");
  }

  function prepareMcq(row) {
    var opts = [row[1], row[2], row[3], row[4]];
    var correct = opts[row[5]];
    var shuffled = shuffle(opts);
    var idx = shuffled.indexOf(correct);
    return { q: row[0], opts: shuffled, ans: idx >= 0 ? idx : 0 };
  }

  function formatOptionHtml(opt, letter) {
    var parts = String(opt).split(" / ");
    var main = esc(parts[0]);
    var sub = parts.length > 1 ? '<span class="opt-ar">' + esc(parts.slice(1).join(" / ")) + "</span>" : "";
    return '<span class="opt-letter">' + letter + '</span><span>' + main + "</span>" + sub;
  }

  function showFeedback(text, ok) {
    var fb = $("feedback");
    fb.textContent = text;
    fb.className = "feedback show " + (ok ? "ok" : "no");
  }

  function hideFeedback() {
    var fb = $("feedback");
    fb.className = "feedback";
    fb.textContent = "";
    $("navRow").style.display = "none";
    var st = $("inlineStatus");
    st.className = "status-banner";
    st.textContent = "";
  }

  function updateHud(label) {
    $("hudStep").textContent = label || ("الخطوة " + Math.min(state.doneUnits + 1, state.totalUnits) + " من " + state.totalUnits);
    $("hudScore").textContent = "النقاط: " + state.score + " / " + state.totalUnits;
    var pct = state.totalUnits ? Math.min(100, Math.round((state.doneUnits / state.totalUnits) * 100)) : 0;
    $("progressFill").style.width = pct + "%";
    renderStagePills();
  }

  function renderStagePills() {
    var el = $("stagePills");
    if (state.mode !== "mixed") {
      el.style.display = "none";
      el.innerHTML = "";
      return;
    }
    el.style.display = "flex";
    var html = "";
    STAGE_DEFS.forEach(function (sd, i) {
      var cls = "stage-pill";
      if (i < state.stageIdx || state.finished) cls += " done";
      else if (i === state.stageIdx) cls += " active";
      html += '<span class="' + cls + '">' + esc(sd.label) + "</span>";
    });
    el.innerHTML = html;
  }

  function buildStageTasks(kind, mcqCount, pairCount, wordCount, tfCount) {
    if (kind === "mcq") {
      return shuffle(state.pool.mcq).slice(0, Math.min(mcqCount, state.pool.mcq.length)).map(prepareMcq);
    }
    if (kind === "match") {
      return [shuffle(state.pool.words).slice(0, Math.min(pairCount, state.pool.words.length))];
    }
    if (kind === "memory") {
      return [shuffle(state.pool.words).slice(0, Math.min(pairCount, state.pool.words.length))];
    }
    if (kind === "scramble") {
      var cand = state.pool.words.filter(function (w) { return /^[a-z]{3,10}$/.test(w[0]); });
      return shuffle(cand).slice(0, Math.min(wordCount, cand.length));
    }
    if (kind === "tf") {
      var ws = state.pool.words;
      if (ws.length < 4) return [];
      var out = [];
      var chosen = shuffle(ws).slice(0, Math.min(tfCount, ws.length));
      chosen.forEach(function (pair, i) {
        var isTrue = i % 2 === 0 ? Math.random() < 0.75 : Math.random() < 0.35;
        var shownAr = pair[1];
        if (!isTrue) {
          var others = ws.filter(function (w) { return w[1] !== pair[1]; });
          if (others.length) shownAr = others[Math.floor(Math.random() * others.length)][1];
        }
        out.push({ en: pair[0], ar: shownAr, truth: isTrue && shownAr === pair[1] });
      });
      return out;
    }
    return [];
  }

  function startGame(modeKey) {
    state.runToken = (state.runToken || 0) + 1;
    state.mode = MODES.some(function (m) { return m.key === modeKey; }) ? modeKey : "mixed";
    $("modeSelect").value = state.mode;
    state.stageIdx = 0;
    state.doneUnits = 0;
    state.score = 0;
    state.finished = false;
    state.reported = false;

    if (state.mode === "mixed") {
      state.stages = [
        { kind: "mcq", tasks: buildStageTasks("mcq", 6, 0, 0, 0) },
        { kind: "match", tasks: buildStageTasks("match", 0, 5, 0, 0) },
        { kind: "scramble", tasks: buildStageTasks("scramble", 0, 0, 4, 0) },
        { kind: "tf", tasks: buildStageTasks("tf", 0, 0, 0, 5) }
      ].filter(function (s) { return s.tasks.length > 0; });
      // count units per stage
      var total = 0;
      state.stages.forEach(function (s) {
        s.units = s.kind === "match" ? s.tasks[0].length : s.tasks.length;
        total += s.units;
      });
      state.totalUnits = Math.max(1, total);
      state.stageTasks = null;
      loadMixedStage(0);
    } else if (state.mode === "mcq") {
      state.items = buildStageTasks("mcq", 10, 0, 0, 0);
      state.totalUnits = Math.max(1, state.items.length);
      state.itemIdx = 0;
      renderMcqItem();
    } else if (state.mode === "match") {
      var pairs = state.pool.words.slice(0, Math.min(12, state.pool.words.length));
      state.matchBatches = [];
      for (var b = 0; b < pairs.length; b += 4) {
        var slice = pairs.slice(b, b + 4);
        if (slice.length >= 2 || state.matchBatches.length === 0) state.matchBatches.push(slice);
      }
      state.totalUnits = Math.max(1, state.matchBatches.reduce(function (acc, x) { return acc + x.length; }, 0));
      state.stageIdx = 0;
      renderMatchBatch(state.matchBatches[0] || []);
    } else if (state.mode === "memory") {
      var mp = state.pool.words.slice(0, 6);
      state.items = mp;
      state.totalUnits = Math.max(1, mp.length);
      renderMemory(mp);
    } else if (state.mode === "scramble") {
      state.items = buildStageTasks("scramble", 0, 0, 8, 0);
      state.totalUnits = Math.max(1, state.items.length);
      state.itemIdx = 0;
      renderScrambleItem();
    } else if (state.mode === "tf") {
      state.items = buildStageTasks("tf", 0, 0, 0, 10);
      state.totalUnits = Math.max(1, state.items.length);
      state.itemIdx = 0;
      renderTfItem();
    }
  }

  function loadMixedStage(idx) {
    state.stageIdx = idx;
    state.itemIdx = 0;
    var st = state.stages[idx];
    if (!st) { finishGame(); return; }
    state.items = st.tasks;
    if (st.kind === "mcq") renderMcqItem();
    else if (st.kind === "match") renderMatchBatch(st.tasks[0]);
    else if (st.kind === "scramble") renderScrambleItem();
    else if (st.kind === "tf") renderTfItem();
  }

  function advanceUnitNext() {
    if (state.mode === "mixed") {
      var st = state.stages[state.stageIdx];
      state.itemIdx++;
      if (st.kind === "match") {
        loadMixedStage(state.stageIdx + 1);
      } else if (state.itemIdx < state.items.length) {
        if (st.kind === "mcq") renderMcqItem();
        else if (st.kind === "scramble") renderScrambleItem();
        else if (st.kind === "tf") renderTfItem();
      } else {
        loadMixedStage(state.stageIdx + 1);
      }
      return;
    }
    if (state.mode === "match") {
      state.stageIdx++;
      if (state.stageIdx >= state.matchBatches.length) { finishGame(); return; }
      renderMatchBatch(state.matchBatches[state.stageIdx]);
      return;
    }
    state.itemIdx++;
    if (state.itemIdx >= state.items.length) { finishGame(); return; }
    if (state.mode === "mcq") renderMcqItem();
    else if (state.mode === "scramble") renderScrambleItem();
    else if (state.mode === "tf") renderTfItem();
  }

  function nextLabel() {
    if (state.mode === "mixed") {
      var st = state.stages[state.stageIdx];
      if (st.kind !== "match" && state.itemIdx + 1 < state.items.length) return "التالي ⬅";
      return state.stageIdx + 1 < state.stages.length ? "المرحلة التالية ⬅" : "عرض النتيجة 🏆";
    }
    if (state.mode === "match") {
      return state.stageIdx + 1 < state.matchBatches.length ? "المجموعة التالية ⬅" : "عرض النتيجة 🏆";
    }
    return state.itemIdx + 1 < state.items.length ? "التالي ⬅" : "عرض النتيجة 🏆";
  }

  function showNextButton() {
    $("btnNext").textContent = nextLabel();
    $("navRow").style.display = "flex";
  }

  // ---------------- MCQ ----------------
  function renderMcqItem() {
    hideFeedback();
    state.locked = false;
    var q = state.items[state.itemIdx];
    if (!q) { advanceMixedSafe(); return; }
    updateHud();
    var letters = ["A", "B", "C", "D"];
    var html = '<div class="q-box">' +
      '<div class="q-en center">' + esc(q.q) + "</div>" +
      '<div class="q-audio-row"><button type="button" class="btn btn-outline btn-sm" id="speakQBtn">🔊 استمع للسؤال</button></div>' +
      "</div>" +
      '<div class="opts-grid" id="mcqOpts">' +
      q.opts.map(function (o, i) {
        return '<button type="button" class="opt-btn" data-idx="' + i + '">' + formatOptionHtml(o, letters[i]) + "</button>";
      }).join("") +
      "</div>";
    $("gameBody").innerHTML = html;
    $("speakQBtn").onclick = function () { speak(q.q.replace(/["“”]/g, "")); };
    var btns = $("mcqOpts").querySelectorAll(".opt-btn");
    btns.forEach(function (b) {
      b.onclick = function () {
        if (state.locked) return;
        state.locked = true;
        var pick = parseInt(b.getAttribute("data-idx"), 10);
        btns.forEach(function (x, xi) {
          x.disabled = true;
          if (xi === q.ans) x.classList.add("correct");
          else if (xi === pick) x.classList.add("wrong");
          else x.classList.add("dim");
        });
        state.doneUnits++;
        if (pick === q.ans) {
          state.score++;
          showFeedback("🎉 إجابة صحيحة! أحسنت!", true);
        } else {
          showFeedback("💡 الإجابة الصحيحة: " + q.opts[q.ans], false);
        }
        updateHud();
        showNextButton();
      };
    });
  }

  function advanceMixedSafe() {
    loadMixedStage(state.stageIdx + 1);
  }

  // ---------------- MATCHING ----------------
  function renderMatchBatch(pairs) {
    hideFeedback();
    if (!pairs || pairs.length < 2) {
      if (state.mode === "match") { finishGame(); return; }
      loadMixedStage(state.stageIdx + 1);
      return;
    }
    state.matchPairs = pairs;
    state.matchSelectedEn = null;
    state.matchMatchedCount = 0;
    state.matchClean = {};
    state.matchWrong = 0;
    pairs.forEach(function (p, idx) { state.matchClean[idx] = true; });

    var arOrder = shuffle(pairs.map(function (p, idx) { return { ar: p[1], idx: idx }; }));
    var enOrder = shuffle(pairs.map(function (p, idx) { return { en: p[0], idx: idx }; }));

    updateHud("توصيل الكلمات (" + state.matchMatchedCount + "/" + pairs.length + ")");
    var html = '<div class="q-box" style="padding:12px"><div class="q-ar" style="margin:0;font-weight:800;color:#1e3a8a">اضغط على الكلمة بالإنجليزية ثم معناها بالعربية (أو بالعكس)</div></div>' +
      '<div class="match-wrap"><div><div class="m-col-title">English</div><div class="m-list" id="matchEnCol">' +
      enOrder.map(function (o) {
        return '<button type="button" class="m-btn en" data-side="en" data-key="' + o.idx + '">' + esc(o.en) + "</button>";
      }).join("") + '</div></div><div><div class="m-col-title">العربية</div><div class="m-list" id="matchArCol">' +
      arOrder.map(function (o) {
        return '<button type="button" class="m-btn" data-side="ar" data-key="' + o.idx + '">' + esc(o.ar) + "</button>";
      }).join("") + "</div></div></div>";
    $("gameBody").innerHTML = html;

    var allBtns = $("gameBody").querySelectorAll(".m-btn");
    allBtns.forEach(function (btn) {
      btn.onclick = function () {
        if (btn.classList.contains("matched")) return;
        var side = btn.getAttribute("data-side");
        var key = parseInt(btn.getAttribute("data-key"), 10);
        if (side === "en") {
          speak(state.matchPairs[key][0]);
          clearSideSelection("en");
          btn.classList.add("selected");
          state.matchSelectedEn = { btn: btn, key: key };
          tryMatch();
        } else {
          btn.classList.toggle("selected");
          tryMatch();
        }
      };
    });
  }

  function clearSideSelection(side) {
    var sel = $("gameBody").querySelectorAll('.m-btn.selected[data-side="' + side + '"]');
    sel.forEach(function (b) { b.classList.remove("selected"); });
  }

  function tryMatch() {
    var enSel = $("gameBody").querySelector('.m-btn.selected[data-side="en"]');
    var arSel = $("gameBody").querySelector('.m-btn.selected[data-side="ar"]');
    if (!enSel || !arSel) return;
    var k1 = parseInt(enSel.getAttribute("data-key"), 10);
    var k2 = parseInt(arSel.getAttribute("data-key"), 10);
    enSel.classList.remove("selected");
    arSel.classList.remove("selected");
    if (k1 === k2) {
      enSel.classList.add("matched");
      arSel.classList.add("matched");
      enSel.disabled = true;
      arSel.disabled = true;
      state.matchMatchedCount++;
      state.doneUnits++;
      if (state.matchClean[k1] !== false) state.score++;
      updateHud("توصيل الكلمات (" + state.matchMatchedCount + "/" + state.matchPairs.length + ")");
      if (state.matchMatchedCount >= state.matchPairs.length) {
        showFeedback("🌟 رائع! أنجزت جميع التوصيلات الصحيحة!", true);
        showNextButton();
      } else {
        showFeedback("✔ توصيلة صحيحة! أكمل بقية الكلمات.", true);
      }
    } else {
      state.matchClean[k1] = false;
      state.matchWrong++;
      enSel.classList.add("shake");
      arSel.classList.add("shake");
      setTimeout(function () {
        enSel.classList.remove("shake");
        arSel.classList.remove("shake");
      }, 380);
      showFeedback("✖ غير متطابق — جرّب كلمة أخرى!", false);
    }
  }

  // ---------------- MEMORY ----------------
  function renderMemory(pairs) {
    hideFeedback();
    if (!pairs || pairs.length < 2) { finishGame(); return; }
    state.memPairs = pairs;
    var cards = [];
    pairs.forEach(function (p, idx) {
      cards.push({ key: idx, kind: "en", text: p[0] });
      cards.push({ key: idx, kind: "ar", text: p[1] });
    });
    cards = shuffle(cards);
    state.memCards = cards;
    state.memOpen = [];
    state.memMatched = 0;
    state.memLock = false;
    state.memClean = {};
    pairs.forEach(function (_, idx) { state.memClean[idx] = true; });

    updateHud("بطاقات الذاكرة (0/" + pairs.length + ")");
    var html = '<div class="q-box" style="padding:12px"><div class="q-ar" style="margin:0;font-weight:800;color:#1e3a8a">اقلب بطاقتين متطابقتين (الكلمة الإنجليزية ومعناها) لإيجاد كل الأزواج</div></div>' +
      '<div class="mem-grid" id="memGrid">' +
      cards.map(function (c, i) {
        return '<button type="button" class="mem-card' + (c.kind === "en" ? " en-card" : "") + '" data-pos="' + i + '">' +
          '<span class="back-icon">🎴</span><span class="front">' + esc(c.text) + "</span></button>";
      }).join("") + "</div>";
    $("gameBody").innerHTML = html;

    $("memGrid").querySelectorAll(".mem-card").forEach(function (btn) {
      btn.onclick = function () {
        if (state.memLock) return;
        var pos = parseInt(btn.getAttribute("data-pos"), 10);
        if (btn.classList.contains("flipped") || btn.classList.contains("matched")) return;
        btn.classList.add("flipped");
        var card = state.memCards[pos];
        if (card.kind === "en") speak(card.text);
        state.memOpen.push({ btn: btn, pos: pos, card: card });
        if (state.memOpen.length === 2) {
          var a = state.memOpen[0], b = state.memOpen[1];
          state.memOpen = [];
          if (a.card.key === b.card.key) {
            a.btn.classList.add("matched");
            b.btn.classList.add("matched");
            a.btn.classList.remove("flipped");
            b.btn.classList.remove("flipped");
            state.memMatched++;
            state.doneUnits++;
            if (state.memClean[a.card.key] !== false) state.score++;
            updateHud("بطاقات الذاكرة (" + state.memMatched + "/" + state.memPairs.length + ")");
            if (state.memMatched >= state.memPairs.length) {
              finishGame();
            } else {
              showFeedback("🧠 ذاكرة رائعة! وجدت زوجاً متطابقاً (" + state.memMatched + "/" + state.memPairs.length + ")", true);
            }
          } else {
            state.memClean[a.card.key] = false;
            state.memClean[b.card.key] = false;
            state.memLock = true;
            var tok = state.runToken;
            setTimeout(function () {
              if (state.runToken !== tok) return;
              a.btn.classList.remove("flipped");
              b.btn.classList.remove("flipped");
              state.memLock = false;
              hideFeedback();
            }, 850);
          }
        }
      };
    });
  }

  // ---------------- SCRAMBLE ----------------
  function scrambleLetters(word) {
    var arr = word.split("");
    for (var tries = 0; tries < 8; tries++) {
      var s = shuffle(arr).join("");
      if (s !== word) return s;
    }
    return arr.reverse().join("");
  }

  function renderScrambleItem() {
    hideFeedback();
    state.scrambleClean = true;
    state.locked = false;
    var pair = state.items[state.itemIdx];
    if (!pair) { advanceMixedSafe(); return; }
    var word = pair[0];
    state.scrambleWord = word;
    state.scrambleAr = pair[1];
    state.scramblePicked = [];
    updateHud();

    var letters = scrambleLetters(word).split("");
    var html = '<div class="hint-box">' +
      '<div class="muted" style="font-weight:700;margin-bottom:4px">رتّب الحروف لتكوين الكلمة الإنجليزية التي تعني:</div>' +
      '<div class="hint-ar">' + esc(pair[1]) + "</div>" +
      '<button type="button" class="btn btn-outline btn-sm" id="hintSpeakBtn">🔊 استمع للكلمة كتلميح</button>' +
      "</div>" +
      '<div class="slots-row" id="slotsRow"></div>' +
      '<div class="tiles-row" id="tilesRow">' +
      letters.map(function (ch, i) {
        return '<button type="button" class="letter-tile" data-pos="' + i + '" data-ch="' + ch + '">' + ch.toUpperCase() + "</button>";
      }).join("") + "</div>" +
      '<div class="btn-row">' +
      '<button type="button" class="btn btn-light btn-sm" id="scrambleClearBtn">⌫ مسح الحروف</button>' +
      '<button type="button" class="btn btn-outline btn-sm" id="scrambleCheckBtn">تحقّق ✓</button>' +
      "</div>";

    $("gameBody").innerHTML = html;
    renderSlots();
    $("hintSpeakBtn").onclick = function () { speak(word); };

    $("tilesRow").querySelectorAll(".letter-tile").forEach(function (t) {
      t.onclick = function () {
        if (state.locked || t.disabled) return;
        t.disabled = true;
        state.scramblePicked.push({ pos: parseInt(t.getAttribute("data-pos"), 10), ch: t.getAttribute("data-ch"), btn: t });
        renderSlots();
        if (state.scramblePicked.length === word.length) {
          var tok = state.runToken;
          setTimeout(function () { if (state.runToken === tok) checkScramble(); }, 180);
        }
      };
    });
    $("scrambleClearBtn").onclick = function () {
      if (state.locked) return;
      resetScramblePicks();
    };
    $("scrambleCheckBtn").onclick = function () {
      if (state.locked) return;
      checkScramble();
    };
  }

  function renderSlots() {
    var row = $("slotsRow");
    if (!row) return;
    var html = "";
    for (var i = 0; i < state.scrambleWord.length; i++) {
      var p = state.scramblePicked[i];
      if (p) {
        html += '<button type="button" class="slot-tile" data-slot="' + i + '">' + p.ch.toUpperCase() + "</button>";
      } else {
        html += '<span class="slot-tile empty"></span>';
      }
    }
    row.innerHTML = html;
    row.querySelectorAll(".slot-tile[data-slot]").forEach(function (s) {
      s.onclick = function () {
        if (state.locked) return;
        var idx = parseInt(s.getAttribute("data-slot"), 10);
        var removed = state.scramblePicked.splice(idx, 1)[0];
        if (removed && removed.btn) removed.btn.disabled = false;
        renderSlots();
      };
    });
  }

  function resetScramblePicks() {
    state.scramblePicked.forEach(function (p) { if (p.btn) p.btn.disabled = false; });
    state.scramblePicked = [];
    renderSlots();
  }

  function checkScramble() {
    if (state.scramblePicked.length !== state.scrambleWord.length) {
      showFeedback("أكمل اختيار جميع الحروف أولاً ✍️", false);
      return;
    }
    var attempt = state.scramblePicked.map(function (p) { return p.ch; }).join("");
    if (attempt === state.scrambleWord) {
      state.locked = true;
      state.doneUnits++;
      if (state.scrambleClean !== false) state.score++;
      speak(state.scrambleWord);
      showFeedback("🎉 أحسنت! الكلمة الصحيحة: " + state.scrambleWord.toUpperCase(), true);
      updateHud();
      showNextButton();
    } else {
      state.scrambleClean = false;
      showFeedback("ليست الكلمة الصحيحة بعد — أعد ترتيب الحروف وحاول مجدداً! 💪", false);
      resetScramblePicks();
    }
  }

  // ---------------- TRUE / FALSE ----------------
  function renderTfItem() {
    hideFeedback();
    state.locked = false;
    var item = state.items[state.itemIdx];
    if (!item) { advanceMixedSafe(); return; }
    updateHud();
    var html = '<div class="q-box">' +
      '<div class="q-ar" style="font-weight:700;color:#475569;margin-bottom:8px">هل المعنى التالي صحيح أم خطأ؟</div>' +
      '<div class="q-en center" style="font-size:1.5rem">' + esc(item.en) + '  =  ' + esc(item.ar) + "</div>" +
      '<div class="q-audio-row"><button type="button" class="btn btn-outline btn-sm" id="tfSpeakBtn">🔊 استمع للكلمة</button></div>' +
      "</div>" +
      '<div class="tf-grid">' +
      '<button type="button" class="tf-btn tf-true" id="tfTrueBtn">✅ صح</button>' +
      '<button type="button" class="tf-btn tf-false" id="tfFalseBtn">❌ خطأ</button>' +
      "</div>";
    $("gameBody").innerHTML = html;
    $("tfSpeakBtn").onclick = function () { speak(item.en); };

    function answer(val) {
      if (state.locked) return;
      state.locked = true;
      $("tfTrueBtn").disabled = true;
      $("tfFalseBtn").disabled = true;
      state.doneUnits++;
      if (val === item.truth) {
        state.score++;
        showFeedback("🎉 صحيح! «" + item.en + "» تعني «" + item.ar + "»", true);
        if (!item.truth) {
          var real = state.pool.words.filter(function (w) { return w[0] === item.en; })[0];
          if (real) showFeedback("🎉 إجابة صحيحة! المعنى الحقيقي لـ «" + item.en + "» هو «" + real[1] + "»", true);
        }
      } else {
        var real2 = state.pool.words.filter(function (w) { return w[0] === item.en; })[0];
        showFeedback("💡 الإجابة " + (item.truth ? "«صح»" : "«خطأ»") + ". «" + item.en + "» تعني «" + (real2 ? real2[1] : item.ar) + "»", false);
      }
      updateHud();
      showNextButton();
    }
    $("tfTrueBtn").onclick = function () { answer(true); };
    $("tfFalseBtn").onclick = function () { answer(false); };
  }

  // ---------------- RESULTS & REPORTING ----------------
  function reportResult(score, total) {
    var payload = {
      type: "exerciseCompleted",
      exerciseId: exerciseId,
      grade: String(grade),
      pageNumber: pageNumber,
      score: score,
      total: total
    };
    var embedded = false;
    try { embedded = window.parent && window.parent !== window; } catch (e) { embedded = false; }
    if (embedded) {
      try {
        var origin = location.origin && location.origin !== "null" ? location.origin : "*";
        window.parent.postMessage(payload, origin);
      } catch (e) {
        try { window.parent.postMessage(payload, "*"); } catch (e2) { /* ignore */ }
      }
    }
    return embedded;
  }

  function finishGame() {
    state.finished = true;
    hideFeedback();
    var total = Math.max(1, state.totalUnits);
    var score = Math.max(0, Math.min(total, state.score));
    var pct = Math.round((score / total) * 100);
    var stars = pct >= 85 ? 3 : pct >= 60 ? 2 : pct >= 35 ? 1 : 0;
    var trophy = stars === 3 ? "🏆" : stars === 2 ? "🥈" : stars === 1 ? "🥉" : "🎯";
    var msg = stars === 3 ? "ممتاز! أداء بطل متألّق 🌟" : stars === 2 ? "جيد جداً! خطوة رائعة نحو الإتقان" : stars === 1 ? "أحسنت المحاولة! أعد اللعب لتحسين نتيجتك" : "محاولة طيبة! التمرين والتكرار يصنعان البطل";

    updateHud("اكتمل النشاط ✓");
    $("progressFill").style.width = "100%";
    renderStagePills();

    var embedded = reportResult(score, total);
    var bannerClass = embedded ? "status-banner show sent" : "status-banner show info";
    var bannerText = embedded
      ? "✅ تم إرسال نتيجتك إلى المنصة تلقائياً! يمكنك إغلاق العارض والعودة لصفحات الكتاب أو إعادة اللعب."
      : "✅ أكملت النشاط بنجاح! للتسجيل في المنصة: عد إلى تبويب «📚 التمارين» في نافذة المنصة واضغط «✅ أنهيت التمرين» (أو افتح التمرين داخل المنصة للتسجيل الفوري).";

    $("gameBody").innerHTML = '<div class="result-card">' +
      '<div class="trophy">' + trophy + "</div>" +
      '<div class="stars">' + "★".repeat(stars) + "☆".repeat(3 - stars) + "</div>" +
      '<div class="result-score">' + score + " / " + total + "</div>" +
      '<div class="result-msg">' + esc(msg) + "</div>" +
      '<div class="muted">نسبة الإتقان: ' + pct + "% • " + esc(MODES.filter(function (m) { return m.key === state.mode; })[0].short) + "</div>" +
      '<div class="btn-row">' +
      '<button type="button" class="btn btn-green" id="playAgainBtn">🔄 إعادة اللعب</button>' +
      '<button type="button" class="btn btn-primary" id="otherGameBtn">🎮 لعبة أخرى لهذه الصفحة</button>' +
      "</div>" +
      '<div class="' + bannerClass + '">' + esc(bannerText) + "</div>" +
      "</div>";
    $("playAgainBtn").onclick = function () { startGame(state.mode); };
    $("otherGameBtn").onclick = function () {
      var idx = MODES.findIndex(function (m) { return m.key === state.mode; });
      var next = MODES[(idx + 1) % MODES.length];
      startGame(next.key);
    };
  }

  // ---------------- BOOT ----------------
  function init() {
    $("gradeBadge").textContent = GRADE_NAMES[grade] || ("الصف " + grade);
    var sel = $("modeSelect");
    sel.innerHTML = MODES.map(function (m) { return '<option value="' + m.key + '">' + esc(m.label) + "</option>"; }).join("");
    sel.onchange = function () { startGame(sel.value); };
    $("btnNext").onclick = function () { advanceUnitNext(); };
    $("btnRestartTop").onclick = function () { startGame(state.mode); };

    loadDataScript().then(function (packs) {
      state.pool = buildPool(packs);
      document.title = state.pool.title + " — " + (GRADE_NAMES[grade] || "");
      $("gameTitle").textContent = state.pool.title;
      $("gameSub").textContent = "العب وتعلّم كلمات وقواعد هذه الصفحة بطريقة تفاعلية ممتعة مع النطق الصوتي والتصحيح الفوري.";
      var meta = "";
      if (pageNumber > 0) meta += '<span class="meta-pill">📄 الصفحة المطبوعة: ' + pageNumber + "</span>";
      meta += '<span class="meta-pill">📚 ' + esc(GRADE_NAMES[grade] || grade) + "</span>";
      meta += '<span class="meta-pill">🧩 ' + state.pool.mcq.length + " سؤال و " + state.pool.words.length + " كلمة في بنك الصفحة</span>";
      $("topMeta").innerHTML = meta;
      $("hubBar").style.display = "flex";
      $("loaderBox").style.display = "none";
      $("gameRoot").style.display = "block";
      startGame(initialMode);
    }).catch(function (err) {
      $("loaderBox").innerHTML = '<div style="font-size:2rem">⚠️</div><div style="font-weight:800;color:#b91c1c;margin:10px 0">' + esc(err.message || "حدث خطأ في التحميل") + '</div><button type="button" class="btn btn-primary" onclick="location.reload()">إعادة المحاولة</button>';
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
