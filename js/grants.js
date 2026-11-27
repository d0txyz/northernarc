/* Northern Arc Grant Finder */
(function () {
  "use strict";

  var PROGRAMS = window.NAPA_PROGRAMS || [];
  var CONFIG = window.NAPA_GF_CONFIG || {};
  var FREE_RESULTS = 5;
  var SCAN_ENDPOINT = CONFIG.scanEndpoint || "";
  /* Free use: quiz runs and AI scans per browser, raised once a visitor shares their details. */
  var LIMITS = { runs: 3, runsLead: 6, scans: 2, scansLead: 4 };

  var REGIONS = [
    ["AB", "Alberta"], ["BC", "British Columbia"], ["SK", "Saskatchewan"], ["MB", "Manitoba"],
    ["ON", "Ontario"], ["QC", "Quebec"], ["NS", "Nova Scotia"], ["NB", "New Brunswick"],
    ["PE", "Prince Edward Island"], ["NL", "Newfoundland and Labrador"],
    ["YT", "Yukon"], ["NT", "Northwest Territories"], ["NU", "Nunavut"]
  ];
  var REGION_NAME = {};
  REGIONS.forEach(function (r) { REGION_NAME[r[0]] = r[1]; });

  var TYPE_LABEL = {
    grant: "Grant or contribution",
    repayable: "Repayable contribution",
    tax: "Tax credit",
    loan: "Loan or financing",
    procurement: "Government procurement",
    partner: "Partnership funding",
    equity: "Equity investment",
    advisory: "Advisory support"
  };

  var STEPS = [
    {
      key: "region", type: "single",
      q: "Where is your company based?",
      hint: "Choose the province or territory where most of the project will happen.",
      options: REGIONS.map(function (r) { return { v: r[0], l: r[1] }; })
    },
    {
      key: "org", type: "single", one: true,
      q: "What kind of organization are you?",
      hint: "Some programs only fund certain types of applicants.",
      options: [
        { v: "business", l: "Incorporated business", d: "For-profit company of any size" },
        { v: "nfp", l: "Not-for-profit or association", d: "Including industry associations and social enterprises" },
        { v: "indigenous", l: "Indigenous community or organization", d: "First Nation, Métis or Inuit government, development corporation or business" }
      ]
    },
    {
      key: "sector", type: "single",
      q: "Which sector fits you best?",
      hint: "Pick the closest match.",
      options: [
        { v: "tech", l: "Technology and AI", d: "Software, data, digital" },
        { v: "defence", l: "Defence and aerospace", d: "Including dual-use technology" },
        { v: "cleantech", l: "Cleantech and energy", d: "Net-zero, renewables, efficiency" },
        { v: "mfg", l: "Advanced manufacturing", d: "Fabrication, production, industrial" },
        { v: "agri", l: "Agriculture and agri-food", d: "Farming, processing, agtech" },
        { v: "minerals", l: "Critical minerals and mining", d: "Exploration, processing" },
        { v: "life", l: "Life sciences and medtech", d: "Health, biotech, devices" },
        { v: "construction", l: "Construction and infrastructure", d: "Building, housing, engineering" },
        { v: "other", l: "Something else", d: "Services, retail, tourism and more" }
      ]
    },
    {
      key: "size", type: "single",
      q: "How many people work for you?",
      hint: "Full-time equivalent employees in Canada.",
      options: [
        { v: "5", l: "1 to 9" },
        { v: "30", l: "10 to 49" },
        { v: "150", l: "50 to 249" },
        { v: "400", l: "250 to 499" },
        { v: "1000", l: "500 or more" }
      ]
    },
    {
      key: "purposes", type: "multi",
      q: "What do you want funding for?",
      hint: "Select everything that applies.",
      options: [
        { v: "rd", l: "Research and new products", d: "R&D, prototypes, technical risk" },
        { v: "commercial", l: "Commercialization and scale-up", d: "Bringing a product to market" },
        { v: "capital", l: "Equipment or facility expansion", d: "New capacity, plants, machinery" },
        { v: "adoption", l: "Adopting AI or digital technology", d: "Automation, productivity" },
        { v: "emissions", l: "Cutting emissions or energy use", d: "Clean technology projects" },
        { v: "export", l: "Exporting and new markets", d: "Including tariff response" },
        { v: "hiring", l: "Hiring and training", d: "Students, new staff, upskilling" },
        { v: "procurement", l: "Selling to government", d: "Contracts, defence supply chains" }
      ]
    },
    {
      key: "budget", type: "single",
      q: "Roughly how large is the project?",
      hint: "Total project cost over the next two years. A rough range is fine.",
      options: [
        { v: "150000|250000", l: "Under $250,000" },
        { v: "600000|1000000", l: "$250,000 to $1 million" },
        { v: "4000000|10000000", l: "$1 million to $10 million" },
        { v: "25000000|50000000", l: "$10 million to $50 million" },
        { v: "75000000|500000000", l: "More than $50 million" }
      ]
    },
    {
      key: "details", type: "details",
      q: "Last step: about your company",
      hint: "Ownership details unlock programs reserved for under-represented founders. All optional.",
      demos: [
        { v: "women", l: "Women-owned or led" },
        { v: "indigenous", l: "Indigenous-owned" },
        { v: "black", l: "Black-owned" },
        { v: "youth", l: "Founder aged 18 to 39" }
      ]
    }
  ];

  var state = { step: 0, answers: { purposes: [], demos: [] }, results: [], unlocked: false, filter: "all", scan: null };

  /* ---------- helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(n) {
    if (n >= 1000000) return "$" + (Math.round(n / 100000) / 10).toString().replace(/\.0$/, "") + "M";
    if (n >= 1000) return "$" + Math.round(n / 1000) + "K";
    return "$" + Math.round(n);
  }
  function store(k, v) { try { localStorage.setItem("napa_gf_" + k, JSON.stringify(v)); } catch (e) {} }
  function load(k) { try { return JSON.parse(localStorage.getItem("napa_gf_" + k)); } catch (e) { return null; } }
  function track(name, data) {
    try {
      if (window.dataLayer) window.dataLayer.push(Object.assign({ event: "grant_finder_" + name }, data || {}));
      if (window.plausible) window.plausible("Grant Finder: " + name);
    } catch (e) {}
  }
  function sectorPhrase(v) {
    var l = STEPS[2].options.filter(function (o) { return o.v === v; })[0].l;
    if (v === "other") return "an";
    l = l.charAt(0).toLowerCase() + l.slice(1);
    return (/^[aeiou]/i.test(l) ? "an " : "a ") + l;
  }
  function programUrl(p, region) {
    return (p.regionUrls && p.regionUrls[region]) || p.url;
  }
  function srcLink(p, region) {
    var u = programUrl(p, region);
    if (!u) return '<span class="gf-src gf-src--none">Ask us for the program contact</span>';
    return '<a class="gf-src" href="' + esc(u) + '" target="_blank" rel="noopener">Official program page</a>';
  }
  function usage() { return load("usage") || { runs: 0, scans: 0 }; }
  function bump(k) { var u = usage(); u[k] = (u[k] || 0) + 1; store("usage", u); return u; }
  function allowance(k) { return state.unlocked ? LIMITS[k + "Lead"] : LIMITS[k]; }
  function left(k) { return Math.max(0, allowance(k) - (usage()[k] || 0)); }

  /* ---------- questionnaire ---------- */
  function renderStep() {
    var s = STEPS[state.step];
    var a = state.answers;
    $("gf-step-num").textContent = "Question " + (state.step + 1) + " of " + STEPS.length;
    $("gf-progress-bar").style.width = ((state.step) / STEPS.length * 100) + "%";
    $("gf-back").hidden = state.step === 0;
    var next = $("gf-next");
    next.textContent = state.step === STEPS.length - 1 ? "See my matches" : "Next";

    var html = '<h2 class="gf-q">' + esc(s.q) + '</h2><p class="gf-hint">' + esc(s.hint) + "</p>";
    if (s.type === "single" || s.type === "multi") {
      html += '<div class="gf-opts' + (s.one ? " gf-opts--one" : "") + '" role="group">';
      s.options.forEach(function (o) {
        var on = s.type === "multi" ? a[s.key].indexOf(o.v) > -1 : a[s.key] === o.v;
        html += '<button type="button" class="gf-opt" data-v="' + esc(o.v) + '" aria-pressed="' + on + '">' +
          esc(o.l) + (o.d ? "<small>" + esc(o.d) + "</small>" : "") + "</button>";
      });
      html += "</div>";
    } else {
      html += '<div class="gf-fields">' +
        '<label>Company name<input type="text" id="gf-company" autocomplete="organization" value="' + esc(a.company || "") + '"></label>' +
        '<label>Company website<input type="url" id="gf-website" placeholder="yourcompany.ca" autocomplete="url" value="' + esc(a.website || "") + '"></label>' +
        "</div>" +
        '<p class="gf-hint" style="margin:16px 0 8px">Ownership (optional)</p><div class="gf-opts" role="group">';
      s.demos.forEach(function (o) {
        html += '<button type="button" class="gf-opt" data-demo="' + o.v + '" aria-pressed="' + (a.demos.indexOf(o.v) > -1) + '">' + esc(o.l) + "</button>";
      });
      html += "</div>";
    }
    $("gf-step").innerHTML = html;
    updateNext();
  }

  function updateNext() {
    var s = STEPS[state.step], a = state.answers, ok = true;
    if (s.type === "single") ok = !!a[s.key];
    if (s.type === "multi") ok = a[s.key].length > 0;
    $("gf-next").disabled = !ok;
  }

  function onStepClick(e) {
    var btn = e.target.closest(".gf-opt");
    if (!btn) return;
    var s = STEPS[state.step], a = state.answers;
    if (btn.dataset.demo) {
      var d = btn.dataset.demo, i = a.demos.indexOf(d);
      if (i > -1) a.demos.splice(i, 1); else a.demos.push(d);
      btn.setAttribute("aria-pressed", i === -1);
      return;
    }
    var v = btn.dataset.v;
    if (s.type === "multi") {
      var j = a[s.key].indexOf(v);
      if (j > -1) a[s.key].splice(j, 1); else a[s.key].push(v);
      btn.setAttribute("aria-pressed", j === -1);
      updateNext();
    } else {
      a[s.key] = v;
      Array.prototype.forEach.call(btn.parentNode.children, function (b) { b.setAttribute("aria-pressed", b === btn); });
      updateNext();
      if (state.step === 0) track("start");
      setTimeout(goNext, 180);
    }
  }

  function goNext() {
    if ($("gf-next").disabled) return;
    if (STEPS[state.step].type === "details") {
      state.answers.company = ($("gf-company").value || "").trim();
      state.answers.website = ($("gf-website").value || "").trim();
    }
    if (state.step < STEPS.length - 1) {
      state.step++;
      renderStep();
    } else {
      finish();
    }
  }

  /* ---------- matching ---------- */
  function match(a) {
    var budget = a.budget.split("|");
    var mid = +budget[0], top = +budget[1];
    var size = +a.size;
    var demos = a.demos.slice();
    if (a.org === "indigenous" && demos.indexOf("indigenous") === -1) demos.push("indigenous");

    var out = [];
    PROGRAMS.forEach(function (p) {
      if (p.regions !== "ALL" && p.regions.indexOf(a.region) === -1) return;
      if (p.orgTypes.indexOf(a.org) === -1) return;
      if (p.maxEmployees && size > p.maxEmployees) return;
      if (p.requiresDemo && demos.indexOf(p.demographic) === -1) return;
      if (p.minProject && top < p.minProject) return;
      /* A program the AI picked from the company's own website skips the sector and purpose filters. */
      var ai = aiPick(p.id);
      var sectorHit = p.sectors.indexOf(a.sector) > -1;
      var sectorAny = p.sectors.indexOf("any") > -1;
      if (!sectorHit && !sectorAny && !ai) return;
      var overlap = a.purposes.filter(function (x) { return p.purposes.indexOf(x) > -1; }).length;
      if (!overlap && !ai) return;
      overlap = Math.max(overlap, 1);

      var score = (sectorHit ? 35 : 22) + 20 + Math.min(overlap - 1, 2) * 6;
      if (p.demographic && demos.indexOf(p.demographic) > -1) score += 10;
      if (p.napa) score += 5;
      if (p.type === "grant") score += 5;
      if (p.minProject && mid >= p.minProject * 2) score += 4;
      if (p.level === "Provincial") score += 2;
      if (p.status === "between-intakes") score -= 4;
      if (p.type === "loan" || p.type === "equity" || p.type === "advisory") score -= 6;
      if (ai) score += ai.fit === "strong" ? 14 : ai.fit === "good" ? 9 : 5;

      var est = 0;
      if ((p.type === "grant" || p.type === "repayable" || p.type === "tax") && p.estCap) {
        est = Math.min(p.estCap, mid * (p.share || 0));
        if (p.purposes.length === 1 && p.purposes[0] === "hiring") est = Math.min(p.estCap, est);
      }
      out.push({ p: p, score: score, ai: ai ? ai.reason : "", est: Math.round(est / 1000) * 1000, fit: score >= 66 ? "strong" : score >= 52 ? "good" : "possible" });
    });
    out.sort(function (x, y) { return y.score - x.score || y.est - x.est; });
    /* Keep the list about funding: at most 4 financing products and 2 advisory services. */
    var fin = 0, adv = 0;
    return out.filter(function (r) {
      if (r.ai) return true;
      if (r.p.type === "loan" || r.p.type === "equity") return ++fin <= 4;
      if (r.p.type === "advisory") return ++adv <= 2;
      return true;
    });
  }

  function aiPick(id) {
    if (!state.scan || !state.scan.programs) return null;
    for (var i = 0; i < state.scan.programs.length; i++) if (state.scan.programs[i].id === id) return state.scan.programs[i];
    return null;
  }

  function totalEstimate(results, mid) {
    var sum = results.reduce(function (t, r) { return t + r.est; }, 0);
    /* Government assistance usually cannot exceed roughly 75% of project costs once stacked. */
    var cap = Math.max(mid * 0.75, 0);
    return { total: Math.min(sum, cap), capped: sum > cap };
  }

  function finish() {
    var a = state.answers;
    if (left("runs") <= 0) { showLimit("runs"); return; }
    bump("runs");
    state.results = match(a);
    store("answers", a);
    track("complete", { matches: state.results.length, region: a.region, sector: a.sector });
    $("gf-progress-bar").style.width = "100%";
    renderResults();
    $("gf-results").hidden = false;
    $("gf-results").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ---------- results ---------- */
  function fundingKind(p) {
    if (p.type === "procurement") return "procurement";
    if (p.type === "loan" || p.type === "equity") return "loan";
    return "funding";
  }

  function itemHtml(r, region) {
    var p = r.p;
    var fitLabel = { strong: "Strong fit", good: "Good fit", possible: "Possible fit" }[r.fit];
    var side = '<div class="gf-item-side"><span class="gf-fit gf-fit--' + r.fit + '">' + fitLabel + "</span>";
    if (r.est > 0) side += '<span class="gf-est">' + money(r.est) + '</span><span class="gf-est-label">est. for your project</span>';
    side += "</div>";
    var tags = '<span class="gf-tag">' + esc(p.level) + "</span> ";
    if (p.napa) tags += '<span class="gf-tag gf-tag--napa">Northern Arc track record</span>';
    if (p.status === "between-intakes") tags += ' <span class="gf-tag">Between intakes</span>';
    return '<article class="gf-item">' +
      "<div><div>" + tags + "</div><h3>" + esc(p.name) + '</h3><div class="gf-agency">' + esc(p.agency) + "</div></div>" + side +
      '<p style="grid-column:1/-1">' + esc(p.summary) + "</p>" +
      (r.ai ? '<div class="gf-ai-why"><strong>Why it fits you:</strong> ' + esc(r.ai) + "</div>" : "") +
      '<div class="gf-meta"><span><strong>Type:</strong> ' + esc(TYPE_LABEL[p.type]) + "</span><span><strong>Amount:</strong> " + esc(p.amountText) +
      "</span><span><strong>Intake:</strong> " + esc(p.intake) + "</span>" + srcLink(p, region) + "</div>" +
      (state.unlocked && p.napaNote ? '<div class="gf-note"><strong>Our note:</strong> ' + esc(p.napaNote) + "</div>" : "") +
      "</article>";
  }

  function lockedHtml() {
    return '<article class="gf-item gf-item--locked" aria-hidden="true"><div><span class="gf-tag">Federal</span><h3>Program name hidden until unlocked</h3><div class="gf-agency">Funding agency</div></div>' +
      '<div class="gf-item-side"><span class="gf-fit gf-fit--good">Good fit</span><span class="gf-est">$000K</span></div>' +
      '<p style="grid-column:1/-1">A matched program with eligibility, amount and intake details tailored to your answers.</p></article>';
  }

  function renderResults() {
    var a = state.answers, res = state.results;
    var mid = +a.budget.split("|")[0];
    var t = totalEstimate(res, mid);
    var name = a.company ? esc(a.company) : "your company";
    $("gf-summary-title").innerHTML = res.length + " programs matched to " + name;
    var counts = { Federal: 0, Provincial: 0 };
    res.forEach(function (r) { counts[r.p.level]++; });
    $("gf-summary-sub").textContent = counts.Federal + " federal and " + counts.Provincial + " provincial programs for " +
      sectorPhrase(a.sector) + " organization in " + REGION_NAME[a.region] + ".";
    $("gf-total").textContent = t.total > 0 ? "Up to " + money(t.total) : "See list";
    $("gf-total-note").textContent = t.capped
      ? "Capped at about 75% of project costs, a common stacking limit. Excludes loans."
      : "Grants, contributions and tax credits. Excludes loans.";
    var aiBox = $("gf-ai");
    if (state.scan) {
      aiBox.hidden = false;
      aiBox.innerHTML = '<p class="gf-ai-label">From our read of ' + esc(state.scan.website || "your website") + (state.scan.demo ? " (demo)" : "") + "</p>" +
        "<h3>" + esc(state.scan.headline) + "</h3>" + (state.scan.company && state.scan.company.summary ? "<p>" + esc(state.scan.company.summary) + "</p>" : "") +
        '<p class="gf-small gf-muted">An automated first screen, not advice. A Briefing confirms eligibility with the program and the department.</p>';
    } else aiBox.hidden = true;
    renderList();
    $("gf-gate").hidden = state.unlocked || res.length <= FREE_RESULTS;
    $("gf-plan").hidden = !state.unlocked;
    if (state.unlocked) renderPlan();
    updateCtaLinks();
  }

  function renderList() {
    var a = state.answers;
    var list = state.results.filter(function (r) {
      var f = state.filter;
      if (f === "all") return true;
      if (f === "Federal" || f === "Provincial") return r.p.level === f;
      return fundingKind(r.p) === f;
    });
    if (!list.length) {
      $("gf-list").innerHTML = '<div class="gf-empty">No programs in this view. Try another filter, or request a Briefing and we will look beyond the programs listed here.</div>';
      return;
    }
    var html = "";
    var limit = state.unlocked ? list.length : FREE_RESULTS;
    list.slice(0, limit).forEach(function (r) { html += itemHtml(r, a.region); });
    if (!state.unlocked && list.length > FREE_RESULTS) {
      for (var i = 0; i < Math.min(2, list.length - FREE_RESULTS); i++) html += lockedHtml();
      html += '<p class="gf-muted gf-small" style="text-align:center">' + (list.length - FREE_RESULTS) + " more matched programs below the line.</p>";
    }
    $("gf-list").innerHTML = html;
  }

  function renderPlan() {
    var res = state.results;
    function pick(fn) { for (var i = 0; i < res.length; i++) if (fn(res[i].p, res[i])) return res[i]; return null; }
    var steps = [];
    var rel = pick(function (p) { return /IRAP|Business Scale-up|\(RAII\)|\(RTRI\)/.test(p.name) && p.type !== "advisory"; });
    if (rel) steps.push(["Open the federal relationship with " + rel.p.name, "Early conversations with program officers shape what a strong application looks like and signal that you are a serious file."]);
    var big = res.filter(function (r) { return (r.p.type === "grant" || r.p.type === "repayable") && r.est >= 250000 && (!rel || r.p.id !== rel.p.id); })
      .sort(function (x, y) { return y.est - x.est; })[0];
    if (big) steps.push(["Build the anchor application: " + big.p.name, "Your largest likely source, estimated at " + money(big.est) + ". Everything else is sequenced around it so programs stack rather than cancel each other out."]);
    var prov = pick(function (p) { return p.level === "Provincial" && p.type !== "tax"; });
    if (prov) steps.push(["Add provincial support: " + prov.p.name, "Provincial dollars can often be stacked with federal funding on the same project, within combined limits."]);
    var tax = res.filter(function (r) { return r.p.type === "tax"; });
    if (tax.length) steps.push(["Claim tax credits on the same spend", tax.map(function (r) { return r.p.name; }).join(", ") + ". Plan these with your accountant, since grant funding can reduce the eligible base."]);
    var hire = pick(function (p) { return p.purposes.length <= 2 && p.purposes.indexOf("hiring") > -1; });
    if (hire) steps.push(["Fund the people: " + hire.p.name, "Lower effort, faster decisions. A useful early win while larger files are assessed."]);
    var proc = pick(function (p) { return p.type === "procurement"; });
    if (proc) steps.push(["Position government as a customer: " + proc.p.name, "Procurement often outlasts any grant. Knowing the buyer before a requirement is posted is what wins work."]);
    steps.push(["Brief the department and the Minister's office before you submit", "Ministers see far more credible projects than there is money for. Files that are already understood get funded. This is the step Northern Arc owns."]);
    $("gf-plan-list").innerHTML = steps.map(function (s) { return "<li><strong>" + esc(s[0]) + "</strong><span>" + esc(s[1]) + "</span></li>"; }).join("");
  }

  function updateCtaLinks() {
    var a = state.answers, q = [];
    if (a.company) q.push("company=" + encodeURIComponent(a.company));
    if (a.website) q.push("website=" + encodeURIComponent(a.website));
    q.push("source=grant-finder");
    $("gf-cta-briefing").href = "briefing?" + q.join("&");
  }

  /* ---------- lead capture ---------- */
  function leadSummary(a) {
    var mid = +a.budget.split("|")[0];
    var t = totalEstimate(state.results, mid);
    var labels = function (step, vals) {
      return STEPS[step].options.filter(function (o) { return vals.indexOf(o.v) > -1; }).map(function (o) { return o.l; }).join(", ");
    };
    return [
      "Source: Northern Arc Grant Finder",
      "Province: " + REGION_NAME[a.region],
      "Organization: " + labels(1, [a.org]),
      "Sector: " + labels(2, [a.sector]),
      "Employees: " + labels(3, [a.size]),
      "Funding for: " + labels(4, a.purposes),
      "Project size: " + labels(5, [a.budget]),
      "Ownership: " + (a.demos.length ? a.demos.join(", ") : "not specified"),
      "Programs matched: " + state.results.length,
      "Estimated stackable funding: " + money(t.total),
      "Top matches: " + state.results.slice(0, 6).map(function (r) { return r.p.name; }).join("; "),
      "Website scan: " + (state.scan ? (state.scan.website || "") + ". " + state.scan.headline + " Picks: " +
        (state.scan.programs || []).map(function (x) { return x.id + " (" + x.fit + ")"; }).join(", ") : "not used"),
      "Free uses so far: " + usage().runs + " searches, " + usage().scans + " website scans"
    ].join("\n");
  }

  function onLeadSubmit(e) {
    e.preventDefault();
    var f = e.target, msg = $("gf-form-msg");
    msg.className = "gf-form-msg";
    if (f._gotcha.value) return;
    var name = f.name.value.trim(), email = f.email.value.trim(), company = f.company.value.trim();
    if (!name || !company || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !f.consent.checked) {
      msg.className = "gf-form-msg is-error";
      msg.textContent = "Please add your name, company and a valid email, and tick the consent box.";
      return;
    }
    var a = state.answers;
    var payload = {
      name: name, email: email, company: company, phone: f.phone.value.trim(),
      website: a.website || "", sector: STEPS[2].options.filter(function (o) { return o.v === a.sector; })[0].l,
      title: "", description: leadSummary(a),
      _subject: "Grant Finder lead: " + company
    };
    var btn = f.querySelector("button[type=submit]");
    btn.disabled = true;
    msg.textContent = "Sending...";

    var done = function () {
      state.unlocked = true;
      store("unlocked", true);
      track("lead", { matches: state.results.length });
      updateScanNote();
      msg.textContent = "";
      renderResults();
      $("gf-plan").scrollIntoView({ behavior: "smooth", block: "start" });
    };
    if (!CONFIG.formEndpoint) { setTimeout(done, 500); return; }
    fetch(CONFIG.formEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (r) {
      if (!r.ok) throw new Error("status " + r.status);
      done();
    }).catch(function () {
      btn.disabled = false;
      msg.className = "gf-form-msg is-error";
      msg.innerHTML = 'Something went wrong sending your details. Please try again, or <a href="contact" style="text-decoration:underline">contact us directly</a>.';
    });
  }

  /* ---------- AI scan ---------- */
  function updateScanNote() {
    var note = $("gf-scan-note");
    if (note) note.textContent = ""; /* No usage warnings; the limit panel appears only when a visitor runs out. */
  }

  function demoScan(site) {
    /* Preview only: the live site calls /api/scan, which reads the website with Claude Haiku. */
    var host = site.replace(/^https?:\/\//i, "").split("/")[0];
    var name = host.split(".")[0]; name = name.charAt(0).toUpperCase() + name.slice(1);
    var ids = PROGRAMS.filter(function (p) { return p.regions === "ALL" && p.orgTypes.indexOf("business") > -1 && p.sectors.indexOf("any") > -1; })
      .slice(0, 3).map(function (p, i) { return { id: p.id, fit: i ? "good" : "strong", reason: "Sample reason. On the live site, this explains why this program fits the company it read." }; });
    return new Promise(function (ok) {
      setTimeout(function () {
        ok({ demo: true, website: host, headline: "Demo result: on the live site, Claude reads " + host + " and writes this line about its best funding angle.",
          company: { name: name, summary: "", province: "unknown", orgType: "business", sector: "mfg", sizeBand: "unknown", purposes: ["capital", "adoption"] },
          programs: ids });
      }, 900);
    });
  }

  /* Cloudflare Turnstile bot check, loaded only when a site key is configured and the visitor starts typing. */
  var ts = { token: "", id: null, loading: false };
  function loadTurnstile() {
    if (!CONFIG.turnstileSiteKey || ts.loading || !SCAN_ENDPOINT) return;
    ts.loading = true;
    window.gfTurnstileReady = function () {
      ts.id = window.turnstile.render("#gf-turnstile", {
        sitekey: CONFIG.turnstileSiteKey, appearance: "interaction-only", action: "scan",
        callback: function (t) { ts.token = t; }, "expired-callback": function () { ts.token = ""; }
      });
    };
    var sc = document.createElement("script");
    sc.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=gfTurnstileReady";
    sc.async = true; document.head.appendChild(sc);
  }
  function resetTurnstile() { ts.token = ""; try { if (ts.id !== null) window.turnstile.reset(ts.id); } catch (e) {} }

  function onScanSubmit(e) {
    e.preventDefault();
    var input = $("gf-scan-url"), msg = $("gf-scan-msg"), btn = e.target.querySelector("button");
    var site = (input.value || "").trim();
    msg.className = "gf-scan-msg";
    if (!/^(https?:\/\/)?[^\s.\/]+(\.[^\s.\/]+)+(\/\S*)?$/i.test(site)) {
      msg.className = "gf-scan-msg is-error"; msg.textContent = "Enter your company website, for example yourcompany.ca."; return;
    }
    if (left("scans") <= 0) { showLimit("scans"); return; }
    if (e.target.company_fax.value) return;
    if (CONFIG.turnstileSiteKey && SCAN_ENDPOINT && !ts.token) {
      loadTurnstile(); msg.textContent = "Running a quick security check. Please press Scan again in a moment."; return;
    }
    btn.disabled = true; msg.textContent = "Reading your website. This takes about 15 seconds...";
    track("scan_start");
    var req = SCAN_ENDPOINT
      ? fetch(SCAN_ENDPOINT, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ website: site, turnstile: ts.token, company_fax: "" }) })
          .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { d._status = r.status; return d; }); })
      : demoScan(site).then(function (d) { d._status = 200; return d; });
    req.then(function (d) {
      btn.disabled = false;
      resetTurnstile();
      if (d._status === 429 && d.error === "limit") { showLimit("scans"); msg.textContent = ""; return; }
      if (d._status === 429 || d._status === 403) { msg.className = "gf-scan-msg is-error"; msg.textContent = d.message || d.error || "Please try again later."; return; }
      if (d._status !== 200 || !d.company) { msg.className = "gf-scan-msg is-error"; msg.textContent = (d.error || "We could not scan that website.") + " You can answer the questions instead."; return; }
      bump("scans"); updateScanNote();
      track("scan_done", { picks: (d.programs || []).length });
      applyScan(d, site);
      msg.textContent = "";
    }).catch(function () {
      resetTurnstile();
      btn.disabled = false; msg.className = "gf-scan-msg is-error"; msg.textContent = "The scan is unavailable right now. You can answer the questions instead.";
    });
  }

  function applyScan(d, site) {
    state.scan = d;
    var c = d.company || {}, a = state.answers;
    if (c.province && REGION_NAME[c.province]) a.region = c.province;
    if (c.orgType) a.org = c.orgType;
    if (c.sector) a.sector = c.sector;
    if (c.sizeBand && c.sizeBand !== "unknown") a.size = c.sizeBand;
    if (c.purposes && c.purposes.length) a.purposes = c.purposes.slice();
    if (c.name && !a.company) a.company = c.name;
    a.website = a.website || site;
    /* Jump to the first question the website could not answer. Budget is never on a website. */
    var first = 0;
    for (var i = 0; i < STEPS.length; i++) {
      var s = STEPS[i];
      if ((s.type === "single" && !a[s.key]) || (s.type === "multi" && !a[s.key].length) || s.type === "details") { first = i; break; }
    }
    state.step = first;
    renderStep();
    var found = [];
    if (a.region) found.push(REGION_NAME[a.region]);
    if (a.sector) found.push(STEPS[2].options.filter(function (o) { return o.v === a.sector; })[0].l.toLowerCase());
    $("gf-scan-found").hidden = false;
    $("gf-scan-found").innerHTML = "<strong>" + esc(c.name || "Your company") + "</strong>" + (found.length ? ": " + esc(found.join(", ")) : "") +
      ". We filled in what your website shows. Answer the rest to see your matches." + (d.demo ? " (Preview demo)" : "");
    $("gf-finder").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function showLimit(kind) {
    track("limit", { kind: kind });
    var box = $("gf-limit");
    $("gf-limit-title").textContent = kind === "scans" ? "You have used your free website scans" : "You have used your free searches";
    $("gf-limit-text").textContent = state.unlocked
      ? "The finder is a first pass. The next step is a person: our team maps your full funding and procurement picture, sets a realistic target and tells you who in government needs to hear about your project."
      : "Share your details to unlock your full results and a few more uses, or skip ahead and let our team do the full review for free.";
    $("gf-limit-unlock").hidden = state.unlocked || $("gf-results").hidden;
    box.hidden = false;
    box.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  /* ---------- directory ---------- */
  var dirShowAll = false;
  function renderDirectory() {
    var q = ($("gf-search").value || "").toLowerCase().trim();
    var region = $("gf-dir-region").value;
    var type = $("gf-dir-type").value;
    var list = PROGRAMS.filter(function (p) {
      if (region && p.regions !== "ALL" && p.regions.indexOf(region) === -1) return false;
      if (type && p.type !== type && !(type === "loan" && p.type === "equity")) return false;
      if (q && (p.name + " " + p.agency + " " + p.summary + " " + (p.eligibility || "")).toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).sort(function (x, y) { return (x.level === y.level ? 0 : x.level === "Federal" ? -1 : 1) || x.name.localeCompare(y.name); });
    $("gf-dir-count").textContent = list.length + " programs" + (region ? " available in " + REGION_NAME[region] : "");
    var shown = dirShowAll || q || region || type ? list : list.slice(0, 12);
    var html = shown.map(function (p) {
      var where = p.regions === "ALL" ? "Canada-wide" : p.regions.map(function (r) { return REGION_NAME[r]; }).join(", ");
      return '<div class="gf-dir-card"><div><span class="gf-tag">' + esc(TYPE_LABEL[p.type]) + '</span></div><h3>' + esc(p.name) + '</h3><div class="gf-agency">' + esc(p.agency) + " · " + esc(where) +
        "</div><p>" + esc(p.summary) + "</p>" + srcLink(p, region) + "</div>";
    }).join("");
    if (shown.length < list.length) html += '<button type="button" class="btn btn--outline gf-dir-more" id="gf-dir-more">Show all ' + list.length + " programs</button>";
    $("gf-dir").innerHTML = html;
  }

  /* ---------- init ---------- */
  function init() {
    if (!$("gf-finder")) return;
    if ($("gf-count")) $("gf-count").textContent = PROGRAMS.length;
    state.unlocked = !!load("unlocked");

    $("gf-step").addEventListener("click", onStepClick);
    $("gf-next").addEventListener("click", goNext);
    $("gf-back").addEventListener("click", function () { if (state.step > 0) { state.step--; renderStep(); } });
    $("gf-lead").addEventListener("submit", onLeadSubmit);
    $("gf-scan").addEventListener("submit", onScanSubmit);
    $("gf-scan-url").addEventListener("focus", loadTurnstile, { once: true });
    $("gf-limit-unlock").addEventListener("click", function () { $("gf-gate").scrollIntoView({ behavior: "smooth", block: "center" }); });
    updateScanNote();
    $("gf-restart").addEventListener("click", function () {
      if (left("runs") <= 0) { showLimit("runs"); return; }
      state.step = 0; state.answers = { purposes: [], demos: [] }; state.scan = null;
      $("gf-limit").hidden = true; $("gf-scan-found").hidden = true;
      $("gf-results").hidden = true; renderStep();
      $("gf-finder").scrollIntoView({ behavior: "smooth", block: "center" });
    });
    document.querySelector(".gf-filters").addEventListener("click", function (e) {
      var c = e.target.closest(".gf-chip"); if (!c) return;
      state.filter = c.dataset.filter;
      Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle("is-on", x === c); });
      renderList();
    });
    ["gf-cta-briefing", "gf-cta-call", "gf-limit-briefing", "gf-limit-call"].forEach(function (id) {
      $(id).addEventListener("click", function () { track(/call$/.test(id) ? "contact_click" : "briefing_click", { from: id }); });
    });

    /* The program directory is optional; the finder also runs embedded on the homepage. */
    var sel = $("gf-dir-region");
    if (sel && $("gf-dir")) {
      REGIONS.forEach(function (r) { var o = document.createElement("option"); o.value = r[0]; o.textContent = r[1]; sel.appendChild(o); });
      $("gf-search").addEventListener("input", renderDirectory);
      sel.addEventListener("change", renderDirectory);
      $("gf-dir-type").addEventListener("change", renderDirectory);
      $("gf-dir").addEventListener("click", function (e) { if (e.target.id === "gf-dir-more") { dirShowAll = true; renderDirectory(); } });
      renderDirectory();
    }

    renderStep();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
