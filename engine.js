/*
 * Triple Creek answer-matching engine — HYBRID (semantic + lexical).
 * Runs in the browser and under node (for tests). No exact-match required:
 * the semantic layer matches by meaning, the lexical layer nails exact names.
 */
(function (root) {
  "use strict";

  // English stopwords + domain noise (words in nearly every ranch answer carry no signal)
  var STOP = new Set(("a an and the is are was were be been being am to of in on at for with without your you you're we our ours i it it's its do does did doing done can could should would will shall may might must have has had if or as by from that this these those how what when where which who whom why me my mine us they them their theirs he she his her hers not no nor yes any all more most some such about into over under out up down off than then so just also very really quite here there onto per " +
    // generic verbs / fillers that carry no topical meaning
    "get gets getting got go goes going gone come comes coming came want wants wanted wanting need needs looking look tell told know knew think guys hey hi hello please thanks thank " +
    "ranch creek triple place spot")
    .split(" ").filter(Boolean));

  // Intent bridges: help the lexical layer when a query word differs from the
  // vocabulary the answers use. (Semantic layer handles most of this on its own.)
  var SYN = {
    arrive:["airport","missoula","drive","transportation","directions","fly","flight","transfer"],
    airport:["missoula","transportation","drive","fly","flight","arrive","transfer"],
    directions:["airport","missoula","drive","transportation","arrive"],
    dog:["pet","pets"], dogs:["pet","pets"], pet:["pets","dog","dogs"], puppy:["pet","dog"],
    kid:["child","children","family","families"], kids:["child","children","family","families"],
    child:["children","kid","kids","family"], children:["kid","kids","family"], baby:["child","kid","infant"],
    cost:["rate","rates","price","priced","nightly","night","expensive","fee","fees"],
    price:["rate","rates","cost","nightly","night","fee"], pricing:["rate","rates","cost","price"],
    much:["cost","price","rate","rates","nightly","expensive"], afford:["cost","price","rate"],
    night:["nightly","rate","rates","price"], nightly:["night","rate","rates","price"],
    food:["cuisine","dining","meal","meals","chef","menu","eat"],
    dining:["cuisine","meal","meals","chef","menu","food"], restaurant:["cuisine","dining","chef","menu","food"],
    meal:["cuisine","dining","chef","menu","food"], meals:["cuisine","dining","chef","menu","food"],
    eat:["cuisine","dining","meal","meals","chef","menu","food"],
    drink:["wine","beer","cocktail","cocktails","alcohol","bar"], drinks:["wine","beer","cocktail","alcohol","bar"],
    alcohol:["wine","beer","cocktail","cocktails","bar","drink"], wine:["alcohol","beer","cocktail"],
    ride:["horseback","horse","riding","horses"], riding:["horseback","horse","horses"],
    horse:["horseback","riding","horses"], horses:["horseback","riding","horse"],
    fish:["fishing","fly"], fishing:["fish","fly"],
    included:["inclusive","includes","include","complimentary","free"],
    include:["inclusive","includes","included","complimentary"], includes:["inclusive","included","complimentary"],
    activity:["activities","excursion","excursions","adventure"], activities:["activity","excursion","adventure"],
    thing:["activities","activity","excursion"], things:["activities","activity","excursion"],
    spa:["massage","facial","treatment","treatments"], massage:["spa","treatment"],
    wifi:["internet","cell","service","connection","signal"], internet:["wifi","cell","service"],
    honeymoon:["romantic","romance","couple","couples","anniversary"], romantic:["honeymoon","romance","couples"],
    wedding:["event","celebration","romantic"], anniversary:["romantic","celebration","couples"],
    location:["located","darby","montana","bitterroot"], located:["location","darby","montana","bitterroot"],
    near:["located","location","close","distance"],
    book:["booking","reservation","reservations","reserve","availability"],
    booking:["book","reservation","reservations","reserve","availability"],
    reservation:["book","booking","reserve","availability"], reserve:["book","booking","reservation"],
    hiring:["careers","career","job","jobs","work","working","apply","employment"],
    job:["careers","career","hiring","work","working","apply"], work:["careers","hiring","job","working"],
    winter:["snow","ski","skiing","snowboard","snowboarding","sleigh"], snow:["winter","ski","skiing"],
    ski:["skiing","snowboard","snowboarding","winter","snow"],
    minimum:["nights","stay","length","minimum"], stay:["nights","length","stay"],
    tip:["gratuity","tipping"], tipping:["gratuity","tip"], gratuity:["tip","tipping"],
    dressing:["dress","wear","attire","clothing"], wear:["dress","attire","clothing","packing","pack"],
    attire:["dress","wear","clothing"], pack:["packing","clothing","wear","bring"], packing:["pack","clothing","wear"],
    kidfriendly:["family","children","kids"], family:["families","children","kids"],
    adult:["adults","couples"], adults:["adult","couples"],
    bear:["bears","grizzly","wildlife"], bears:["bear","grizzly","wildlife"], grizzly:["bear","bears","wildlife"],
    wildlife:["elk","bison","bear","bears","deer","animals"], animal:["wildlife","elk","bison"], animals:["wildlife","elk","bison"],
    safe:["safety","dangerous","danger"], dangerous:["safe","safety","danger"],
    weather:["temperature","cold","chilly","climate","season"], cold:["chilly","weather","winter"],
    price_per:["fee","charge","additional","extra"], extra:["additional","fee","charge"],
    brochure:["literature","info","information"], info:["brochure","literature","information"],
    contact:["reservations","book","booking","email","phone"], email:["contact","reservations"], phone:["contact","reservations"]
  };

  function stem(w) { return (w.length > 3 && w.slice(-1) === "s") ? w.slice(0, -1) : w; }

  function tok(s) {
    // hyphens split into separate tokens ("gluten-free" -> "gluten","free")
    return (s || "").toLowerCase().replace(/[^a-z0-9\s']/g, " ").split(/\s+/)
      .map(function (w) { return w.replace(/'s$/, ""); })
      .filter(function (w) { return w && w.length > 1 && !STOP.has(w); })
      .map(stem);
  }
  function uniq(a) { return Array.from(new Set(a)); }

  // Levenshtein <=1 for typo tolerance on longer tokens
  function near(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    if (a.length < 4 || b.length < 4) return false;
    var i = 0, j = 0, edits = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (a.length < b.length) j++;
      else { i++; j++; }
    }
    if (i < a.length || j < b.length) edits++;
    return edits <= 1;
  }

  var DEF_IDF, IDF, PAIRS = [];

  function buildIndex(pairs) {
    PAIRS = pairs.map(function (p, i) {
      var qt = tok(p.question), at = tok(p.answer), tt = tok(p.topic);
      return Object.assign({}, p, {
        _i: i, _q: qt, _a: at, _t: tt,
        _qs: new Set(qt), _as: new Set(at), _ts: new Set(tt),
        _all: new Set(qt.concat(at, tt)),
        _allArr: uniq(qt.concat(at, tt))
      });
    });
    var N = PAIRS.length, df = {};
    PAIRS.forEach(function (p) { p._all.forEach(function (w) { df[w] = (df[w] || 0) + 1; }); });
    IDF = {};
    Object.keys(df).forEach(function (w) { IDF[w] = Math.log((N + 1) / (df[w] + 0.5)) + 1; });
    DEF_IDF = Math.log((N + 1) / 0.5) + 1;
    return { count: N };
  }
  function idf(w) { return IDF[w] != null ? IDF[w] : DEF_IDF; }

  var W_TOPIC = 3.0, W_QUES = 2.2, W_ANS = 0.5;

  // Lexical relevance for every pair.
  // Returns per-pair {s: weighted score, strong: # of ORIGINAL query tokens found
  // in that pair's question/topic (exact or typo)} plus max and origCount.
  function lexScores(query) {
    var qOrig = uniq(tok(query));
    if (!qOrig.length) return { by: {}, max: 0, origCount: 0, qOrig: [] };
    var expanded = qOrig.slice();
    qOrig.forEach(function (w) { var s = SYN[w]; if (s) s.forEach(function (x) { expanded.push(stem(x)); }); });
    var qExp = uniq(expanded);
    var origSet = new Set(qOrig);
    var by = {}, max = 0;
    PAIRS.forEach(function (p) {
      var s = 0, strong = 0;
      // strong = original tokens hitting the QUESTION or TOPIC (high precision)
      qOrig.forEach(function (w) {
        var hitQT = p._qs.has(w) || p._ts.has(w);
        if (!hitQT) {
          for (var k = 0; k < p._q.length; k++) { if (near(w, p._q[k])) { hitQT = true; break; } }
          if (!hitQT) for (var m = 0; m < p._t.length; m++) { if (near(w, p._t[m])) { hitQT = true; break; } }
        }
        if (hitQT) strong++;
      });
      qExp.forEach(function (w) {
        var weight = origSet.has(w) ? 1 : 0.55;
        var iw = idf(w);
        var inT = p._ts.has(w), inQ = p._qs.has(w), inA = p._as.has(w);
        if (!inT && !inQ && !inA && origSet.has(w)) {
          for (var k = 0; k < p._allArr.length; k++) {
            if (near(w, p._allArr[k])) { inA = true; iw *= 0.8; break; }
          }
        }
        if (inT) s += iw * W_TOPIC * weight;
        if (inQ) s += iw * W_QUES * weight;
        if (inA) s += iw * W_ANS * weight;
      });
      var shared = 0; qOrig.forEach(function (w) { if (p._all.has(w)) shared++; });
      s *= (1 + (shared / qOrig.length) * 0.5);
      if (s > 0 || strong > 0) { by[p._i] = { s: s, strong: strong }; if (s > max) max = s; }
    });
    return { by: by, max: max, origCount: qOrig.length, qOrig: qOrig };
  }

  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  function cosine(a, b) {
    if (!a || !b) return 0;
    var d = 0; for (var i = 0; i < a.length; i++) d += a[i] * b[i];
    return d; // vectors are pre-normalized
  }

  // Tunable knobs
  var CFG = {
    W_SEM: 0.80, W_LEX: 0.20,     // ranking blend (semantic-led so it matches by meaning)
    LEXSTRONG_BOOST: 0.14,        // exact/typo term match in question/topic boosts ranking
    AVEC_FACTOR: 0.92,            // answer-vector similarity discounted vs question-vector
    AGREE_BONUS: 0.05,
    // Semantic-similarity band edges (cosine):
    S_STRONG: 0.58,              // clearly the same question
    S_GOOD: 0.44,               // confidently related
    S_CLOSEST: 0.32,            // real but modest signal -> show hedged; below this => no match
    LEXSTRONG_FLOOR: 0.60        // majority of query's real words matched a question/topic
  };

  /*
   * rank(query, queryVec)
   *  - queryVec: Float array (384) if semantic layer ready, else null/undefined
   * Returns { results, top, confident, band, C, mode }
   *  band: "strong" | "good" | "closest" | "none"
   */
  function rank(query, queryVec) {
    var q = (query || "").trim();
    if (!q) return { results: [], top: null, confident: false, band: "none", C: 0, mode: "empty" };

    var lex = lexScores(q);
    // semantic only if we have BOTH a query vector and precomputed answer vectors
    var hasSem = !!(queryVec && queryVec.length && PAIRS[0] && PAIRS[0].qvec);
    var sems = [];
    var results = PAIRS.map(function (p) {
      var info = lex.by[p._i] || { s: 0, strong: 0 };
      var lexN = lex.max > 0 ? info.s / lex.max : 0;
      var lexStrong = lex.origCount > 0 ? info.strong / lex.origCount : 0;
      var semS = 0;
      if (hasSem) {
        var cq = cosine(queryVec, p.qvec);
        var ca = cosine(queryVec, p.avec) * CFG.AVEC_FACTOR;
        semS = Math.max(cq, ca);
        sems.push(semS);
      }
      var combined;
      if (hasSem) {
        combined = CFG.W_SEM * semS + CFG.W_LEX * lexN + CFG.LEXSTRONG_BOOST * lexStrong;
        if (semS > 0.4 && lexN > 0.4) combined += CFG.AGREE_BONUS;
      } else {
        combined = 0.7 * lexN + 0.3 * lexStrong;
      }
      // prefer the ranch's real comment/DM voice over website copy on close matches;
      // website answers still win when they're clearly the better fit (gap questions).
      if ((p.source || "").toLowerCase().indexOf("web") < 0) combined += 0.03;
      return Object.assign({}, p, { _lexN: lexN, _lexStrong: lexStrong, _sem: semS, _combined: combined });
    }).filter(function (r) { return r._combined > 0 || r._sem > 0.05; })
      .sort(function (a, b) { return b._combined - a._combined; });

    var top = results[0] || null;
    if (!top) return { results: [], top: null, confident: false, band: "none", C: 0, mode: hasSem ? "hybrid" : "lexical" };

    // Band via a 0..3 level, semantic-led with lexical agreement bumping it up.
    // Levels: 0 none, 1 closest (hedged), 2 good, 3 strong.
    var LV = ["none", "closest", "good", "strong"];
    var s = top._sem, lexN = top._lexN, strongLex = top._lexStrong, level, C, margin = 0;

    if (hasSem) {
      margin = s - median(sems);
      // base level from semantic similarity alone
      level = s >= CFG.S_STRONG ? 3 : s >= CFG.S_GOOD ? 2 : s >= CFG.S_CLOSEST ? 1 : 0;
      // keyword/typo path: the MAJORITY of the user's real words matched a question/topic.
      // Multi-word matches are trustworthy on their own (handles typos, low-embedding queries);
      // a SINGLE-word match needs real semantic agreement so a lone homonym ("tip"→"packing
      // tips", "wifi", "safe") can't reach confident on one stray keyword.
      if (strongLex >= CFG.LEXSTRONG_FLOOR) {
        if (lex.origCount >= 2 && s >= 0.15) level = Math.max(level, 2);
        else if (lex.origCount === 1 && s >= CFG.S_CLOSEST) level = Math.max(level, 2);
      }
      // mild agreement bump: only promote when semantics already say "related" (s>=0.40),
      // so a lone stray keyword on an off-topic answer ("tour", "time") can't reach confident.
      if (s >= 0.40 && (strongLex >= 0.4 || lexN >= 0.6)) level = Math.min(3, level + 1);
      C = 0.82 * s + 0.12 * (strongLex >= 0.6 ? 1 : strongLex) + 0.06 * lexN;
    } else {
      // lexical-only (semantic model still loading): stay useful for keyword queries
      level = strongLex >= CFG.LEXSTRONG_FLOOR ? 2 : lexN >= 0.5 ? 2 : lexN >= 0.22 ? 1 : 0;
      C = 0.6 * lexN + 0.4 * strongLex;
    }
    // keep the confidence bar visually consistent with the band label
    if (level === 3) C = Math.max(C, 0.80);
    else if (level === 2) C = Math.max(C, 0.56);
    else if (level === 1) C = Math.max(C, 0.36);
    C = Math.min(1, C);

    var band = LV[level];
    top._margin = margin; top._C = C; top._band = band;
    return {
      results: results, top: top, confident: level >= 2,
      band: band, C: C, margin: margin, mode: hasSem ? "hybrid" : "lexical"
    };
  }

  var api = {
    tok: tok, buildIndex: buildIndex, rank: rank, lexScores: lexScores, cosine: cosine,
    CFG: CFG, get PAIRS() { return PAIRS; }
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.TCR = api;
})(typeof window !== "undefined" ? window : globalThis);
