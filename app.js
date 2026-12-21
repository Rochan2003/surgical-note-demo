// Demo page: start a run, poll it, and draw each stage as it arrives.
// With <body data-mode="replay"> it plays saved runs instead (no server, no models), see build_replay.py
const REPLAY = document.body.dataset.mode === "replay";
const CODE_URL = "https://github.com/Rochan2003/grounded-surgical-note-generation";
// how long each stage takes in a replay, the real timings are shown under the results
const PACE = { steps: 1.2, frames: 1.5, claims: 2.5, check: 1 };
const NOTE_CHARS_PER_S = 250;
const replay = { index: [], runs: {}, t0: 0 };

const STEP_COLORS = {
  Preparation: "#257de0",
  CalotTriangleDissection: "#f47230",
  ClippingCutting: "#00b894",
  GallbladderDissection: "#f2a600",
  GallbladderPackaging: "#ee7fac",
  CleaningCoagulation: "#008a17",
  GallbladderRetraction: "#6a4ce2",
};
const STAGES = ["steps", "frames", "note", "claims", "check"];

const $ = (sel) => document.querySelector(sel);
let mode = "cholec";
let uploadId = null;
let job = null;
let shown = null; // the finished run on the page, so the link can run the other version of the same video
let timer = null;
let drawn = {};

function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const k of kids) e.append(k);
  return e;
}

function mmss(t) {
  t = Math.round(t);
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

function pct(x) {
  return `${(100 * Math.max(0, Math.min(1, x))).toFixed(3)}%`;
}

function frameUrl(k) {
  const name = `${String(k).padStart(2, "0")}.jpg`;
  return REPLAY ? `runs/${job}/frames/${name}` : `/frames/${job}/${name}`;
}

function showError(msg) {
  $("#error").textContent = msg;
  $("#error").hidden = !msg;
}

// ---------------------------------------------------------------------------------------------------------------
async function init() {
  const videos = REPLAY ? await initReplay() : (await (await fetch("/api/videos")).json()).videos;
  const sel = $("#video");
  for (const v of videos) sel.add(new Option(`Video ${v.slice(5)}`, v));
  if (!videos.length) showError("No Cholec80 videos found. Is the drive with the data connected?");

  $("#tab-cholec").onclick = () => setMode("cholec");
  $("#tab-upload").onclick = () => setMode("upload");
  $("#file").onchange = onFile;
  $("#run").onclick = () => run(false);
  $("#switch-run").onclick = (e) => {
    e.preventDefault();
    if (shown.cholec80) {
      setMode("cholec");
      $("#video").value = shown.label;
    }
    run(!shown.hidden);
  };
  $("#lightbox").onclick = () => ($("#lightbox").hidden = true);
  document.addEventListener("keydown", (e) => e.key === "Escape" && ($("#lightbox").hidden = true));

  // the run id sits in the address, so a reload (or a shared link) goes back to the same run
  const m = location.hash.match(REPLAY ? /^#run=(video\d\d-(?:normal|cut))$/ : /^#run=([0-9a-f]{8})$/);
  if (m) attach(m[1], true);
}

async function initReplay() {
  replay.index = await (await fetch("runs/index.json")).json();
  const machine = replay.index[0] ? replay.index[0].machine : "a laptop";
  document.querySelector(".pill").textContent = "Replay of real runs · no models run here";
  document.querySelector(".seg").hidden = true;
  $("#run").textContent = "Replay the run";
  document.querySelector("#intro .muted").innerHTML = `These are saved runs of the demo on my laptop (${machine}). ` +
    "Pick a video and press <b>Replay the run</b>. Once it is done, a link under the frame check shows the same " +
    "video with a step the recording missed.";
  const credit = el("p", "credit", "Built by Rochan Hanumanthu (Northeastern University). Code: ");
  const link = el("a", null, "GitHub");
  link.href = CODE_URL;
  link.target = "_blank";
  link.rel = "noopener";
  credit.append(link, ".");
  document.querySelector(".about").append(credit);

  // the walkthrough only loads from YouTube once it is clicked
  const video = $("#walkthrough");
  video.onclick = () => {
    const player = el("iframe");
    player.src = `https://www.youtube-nocookie.com/embed/${video.dataset.yt}?autoplay=1&rel=0&playsinline=1`;
    player.title = "Walkthrough video";
    player.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
    player.referrerPolicy = "strict-origin-when-cross-origin";
    video.replaceWith(el("div", "video", player));
  };
  $("#try-it").onclick = (e) => {
    e.preventDefault();
    $("#try").scrollIntoView({ behavior: "smooth", block: "start" });
    const button = $("#run");
    button.classList.remove("nudge");
    void button.offsetWidth; // restarts the pulse if it is clicked twice
    button.classList.add("nudge");
  };
  return [...new Set(replay.index.map((r) => r.label))];
}

function replayJob(key) {
  // the saved run, handed out stage by stage like the server does during a live run
  const saved = replay.runs[key];
  const r = saved.result;
  const noteTime = Math.min(14, Math.max(6, r.raw_note.length / NOTE_CHARS_PER_S));
  const pace = [["steps", PACE.steps], ["frames", PACE.frames], ["note", noteTime], ["claims", PACE.claims],
    ["check", PACE.check]];
  const t = (performance.now() - replay.t0) / 1000;
  let end = 0;
  for (const [stage, secs] of pace) {
    const start = end;
    end += secs;
    if (t < end) {
      const at = STAGES.indexOf(stage);
      const share = stage === "note" ? (t - start) / secs : at > 2 ? 1 : 0;
      return { id: key, label: saved.label, stage, elapsed: t, error: null, result: null,
        partial: at >= 2 ? r : null, note: r.raw_note.slice(0, Math.floor(share * r.raw_note.length)) };
    }
  }
  return { id: key, label: saved.label, stage: "done", elapsed: end, error: null, result: r, partial: r,
    note: r.raw_note };
}

function setMode(m) {
  mode = m;
  $("#tab-cholec").classList.toggle("on", m === "cholec");
  $("#tab-upload").classList.toggle("on", m === "upload");
  $("#cholec-box").hidden = m !== "cholec";
  $("#upload-box").hidden = m !== "upload";
}

function onFile() {
  const file = $("#file").files[0];
  if (!file) return;
  $("#file-name").textContent = file.name;
  uploadId = null;
  $("#run").disabled = true;
  const xhr = new XMLHttpRequest();
  xhr.open("POST", "/api/upload");
  xhr.setRequestHeader("X-Filename", file.name);
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) $("#upload-status").textContent = `Uploading… ${Math.round((100 * e.loaded) / e.total)}%`;
  };
  xhr.onload = () => {
    $("#run").disabled = false;
    if (xhr.status !== 200) return showError("Upload failed");
    uploadId = JSON.parse(xhr.responseText).upload;
    $("#upload-status").textContent = `Ready (${(file.size / 1e6).toFixed(0)} MB)`;
  };
  xhr.onerror = () => {
    $("#run").disabled = false;
    showError("Upload failed");
  };
  xhr.send(file);
}

// hide = cut the clipping step out first, to show what the check does when the recording missed a step
async function run(hide) {
  showError("");
  if (REPLAY) {
    const key = `${$("#video").value}-${hide ? "cut" : "normal"}`;
    if (!replay.index.some((r) => r.key === key)) return showError("That run was not saved.");
    return attach(key);
  }
  const source = mode === "cholec" ? $("#video").value : uploadId ? `upload:${uploadId}` : "";
  const res = await fetch("/api/run", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source, hide }),
  });
  const data = await res.json();
  if (!res.ok) return showError(data.error);
  attach(data.job);
}

async function attach(id, fromLink = false) {
  if (REPLAY) {
    try {
      replay.runs[id] = replay.runs[id] || (await (await fetch(`runs/${id}/run.json`)).json());
    } catch {
      history.replaceState(null, "", location.pathname);
      return;
    }
    // a link opens on the finished run, the button plays it from the start
    replay.t0 = fromLink ? -Infinity : performance.now();
  }
  job = id;
  drawn = {};
  history.replaceState(null, "", `#run=${id}`);
  $("#run").disabled = true;
  $("#intro").hidden = true;
  $("#results").hidden = true;
  $("#working").hidden = false;
  $("#working-text").textContent = "Starting…";
  $("#note").textContent = "";
  $("#note-status").textContent = "";
  $("#note-status").className = "status";
  $("#checks").innerHTML = '<p class="muted">Waiting for the note…</p>';
  $("#switch").hidden = true;
  $("#timings").textContent = "";
  poll();
}

async function poll() {
  clearTimeout(timer);
  if (REPLAY) {
    const j = replayJob(job);
    draw(j);
    if (j.stage === "done") $("#run").disabled = false;
    else timer = setTimeout(poll, 100);
    return;
  }
  let res;
  try {
    res = await fetch(`/api/job/${job}`);
  } catch {
    $("#run").disabled = false;
    $("#working").hidden = true;
    return showError("Lost the connection to the demo server. Is it still running?");
  }
  if (res.status === 404) {
    // an old address from before the server was restarted
    history.replaceState(null, "", location.pathname);
    $("#intro").hidden = false;
    $("#working").hidden = true;
    $("#run").disabled = false;
    return;
  }
  const j = await res.json();
  draw(j);
  if (j.stage === "done" || j.stage === "error") $("#run").disabled = false;
  else timer = setTimeout(poll, 250);
}

// ---------------------------------------------------------------------------------------------------------------
function draw(j) {
  const at = STAGES.indexOf(j.stage);
  document.querySelectorAll("#stages li").forEach((li, i) => {
    li.className = j.stage === "done" || (at >= 0 && i < at) ? "done" : i === at ? "active" : "";
  });
  if (REPLAY) {
    const real = j.result && Object.values(j.result.timings).reduce((a, b) => a + b, 0);
    $("#elapsed").textContent = j.stage === "done" ? `the real run took ${Math.round(real)} s` : "replaying…";
  } else {
    $("#elapsed").textContent = j.stage === "done" ? `done in ${Math.round(j.elapsed)} s` : `${Math.round(j.elapsed)} s`;
  }
  if (j.error) {
    showError(j.error);
    document.querySelectorAll("#stages li.active").forEach((li) => (li.className = ""));
  }
  const d = j.result || j.partial;
  // until the first results arrive, a small card says what is happening
  $("#working").hidden = !!d || !!j.error;
  $("#working-text").textContent = { steps: "Finding the surgical steps in the video…",
    frames: "Picking 32 frames across the steps…" }[j.stage] || "Starting…";
  if (d && !drawn.partial) {
    $("#results").hidden = false;
    const m = /^video(\d\d)$/.exec(j.label);
    $("#video-label").textContent = (m ? `Video ${m[1]} · held-out Cholec80` : j.label) +
      (d.hidden ? " · clipping cut out" : "");
    if (d.cholec80 && [...$("#video").options].some((o) => o.value === j.label)) {
      setMode("cholec");
      $("#video").value = j.label;
    } else if (!d.cholec80 && !REPLAY) {
      setMode("upload");
      $("#file-name").textContent = j.label;
    }
    drawTimeline(d);
    drawFrames(d);
    drawn.partial = true;
  }
  const status = { note: ["writing", "Writing…"], claims: ["checking", "Checking…"], check: ["checking", "Checking…"],
    done: ["done", "✓ Checked against the frames"] }[j.stage] || ["", ""];
  $("#note-status").className = `status ${status[0]}`;
  $("#note-status").textContent = status[1];
  // the note shows as it is written, then the check marks its lines in place
  if (j.note && !drawn.result) {
    $("#note").textContent = j.note.replace(/\*\*|__/g, "").replace(/^#+\s*/gm, "");
    $("#note").classList.toggle("writing", j.stage === "note");
    // follow the text while it is written
    if (j.stage === "note") $("#note").scrollTop = $("#note").scrollHeight;
  }
  if (j.result && !drawn.result) {
    $("#note").classList.remove("writing");
    drawFrames(j.result);
    drawChecks(j.result);
    drawTimings(j.result);
    drawSwitch(j);
    drawn.result = true;
  }
}

function drawSwitch(j) {
  // the link to the other version of the same video: with the clipping step cut out, or back to the full video
  const hidden = !!j.result.hidden;
  shown = { label: j.label, hidden, cholec80: j.result.cholec80 };
  const other = `${j.label}-${hidden ? "normal" : "cut"}`;
  // an upload can only be run again while its upload id is known (not after a reload)
  $("#switch").hidden = !(REPLAY ? replay.index.some((r) => r.key === other) : shown.cholec80 || uploadId);
  $("#switch-run").textContent = hidden ? "← Back to the full video" : "See the check catch a step the recording missed →";
  $("#switch-hint").textContent = hidden ? "The same video with nothing cut out." :
    "The same video with the clipping step cut out, like a recording that missed it.";
}

function textOn(hex) {
  // near-black or white, whichever reads better on the step colour
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (lum + 0.05) / 0.05 > 1.05 / (lum + 0.05) ? "#0f172a" : "#ffffff";
}

function drawTimeline(d) {
  const box = $("#timeline");
  box.innerHTML = "";
  const bar = el("div", "tl-bar");
  d.timeline.forEach((s, i) => {
    const seg = el("div", "tl-seg" + (i === d.timeline.length - 1 ? " last" : ""));
    seg.style.left = pct(s.start / d.duration);
    seg.style.width = pct((s.end - s.start) / d.duration);
    seg.style.background = STEP_COLORS[s.phase];
    seg.title = `${s.name}  ${mmss(s.start)}–${mmss(s.end)}`;
    const name = el("span", null, s.name);
    name.style.color = textOn(STEP_COLORS[s.phase]);
    seg.append(name);
    bar.append(seg);
  });
  for (const f of d.frames) {
    const t = el("div", "tl-tick");
    t.style.left = pct(f.shown / d.duration);
    bar.append(t);
  }
  box.append(bar);
  // step names only where the segment is wide enough to read them
  bar.querySelectorAll(".tl-seg span").forEach((s) => s.parentElement.clientWidth < 70 && s.remove());
  const axis = el("div", "tl-axis");
  // as many time labels as fit the bar, about one per 70 px
  const room = Math.max(3, Math.floor(bar.getBoundingClientRect().width / 70));
  const step = [60, 120, 300, 600, 900, 1200].find((s) => d.duration / s <= room) || 1800;
  for (let t = 0; t <= d.duration; t += step) {
    const tick = el("span", null, mmss(t));
    tick.style.left = pct(t / d.duration);
    axis.append(tick);
  }
  box.append(axis);

  const legend = $("#legend");
  legend.innerHTML = "";
  for (const s of d.steps) {
    const i = el("i");
    i.style.background = STEP_COLORS[s.phase];
    legend.append(el("span", null, i, s.name));
  }

  const cap = $("#tl-caption");
  cap.innerHTML = "";
  if (d.hidden) {
    cap.append(el("b", null, "Missed step simulated: "),
      `the ${d.hidden.seconds} s clipping step (${d.hidden.start}–${d.hidden.end}) was cut out of the video before anything ran. `);
  }
  cap.append("Ticks mark the 32 frames the model looked at.");
}

function drawFrames(d) {
  const grid = $("#frames");
  grid.innerHTML = "";
  for (const f of d.frames) {
    const fig = el("figure", "frame");
    fig.style.setProperty("--c", STEP_COLORS[f.phase]);
    const img = new Image();
    img.src = frameUrl(f.k);
    img.alt = `Frame ${f.k + 1}`;
    fig.append(img, el("figcaption", null, el("b", null, `${f.k + 1}`), ` · ${f.time_shown} · ${f.step}`));
    fig.title = `Frame ${f.k + 1} at ${f.time_shown}: ${f.step}`;
    fig.onclick = () => openFrame(f);
    grid.append(fig);
  }
}

function openFrame(f) {
  $("#lightbox-img").src = frameUrl(f.k);
  let cap = `Frame ${f.k + 1} · ${f.time_shown} · detector's step: ${f.step}`;
  if (f.model_step) cap += ` · frame model: ${f.model_step} (${f.model_p.toFixed(2)})`;
  $("#lightbox-cap").textContent = cap;
  $("#lightbox").hidden = false;
}

function drawChecks(d) {
  // one verdict card per checked step: the claim, the frame that decided it and its score against the cutoff
  const box = $("#checks");
  box.innerHTML = "";
  d.checks.forEach((c, n) => {
    const card = el("div", `verdict ${c.verdict.replace(" ", "-")}`);
    card.style.animationDelay = `${n * 150}ms`;
    const chip = { kept: "✓ Seen in the video", removed: "✕ Not in the video", "not claimed": "Not claimed" };
    card.append(el("div", "v-top", el("b", "v-step", c.step), el("span", "chip", chip[c.verdict] || "No answer")));
    if (c.verdict === "kept" || c.verdict === "removed") {
      const img = new Image();
      img.src = frameUrl(c.best_frame);
      img.alt = `Frame ${c.best_frame + 1}`;
      img.title = `Best frame for ${c.step}`;
      img.onclick = () => openFrame(d.frames[c.best_frame]);
      const fill = el("div", "fill");
      fill.style.width = "0%";
      const cut = el("div", "cut");
      cut.style.left = pct(c.cutoff);
      const labels = el("div", "g-labels", el("span", null, `best: frame ${c.best_frame + 1} · ${c.best_score.toFixed(2)}`),
        el("span", null, `cutoff ${c.cutoff.toFixed(2)}`));
      const where = c.places > 1 ? ` in ${c.places === 2 ? "both" : `all ${c.places}`} places the note says it` : "";
      card.append(el("p", "v-quote", `“${c.quote}”`),
        el("div", "v-evidence", img, el("div", null, el("div", "gauge", fill, cut), labels)),
        el("p", "v-note", c.verdict === "kept" ? "A frame shows this step, so the line stays in the note." :
          `No frame shows this step, so it is struck from the note${where}.`));
      // the bar grows to the score once the card is on the page
      requestAnimationFrame(() => requestAnimationFrame(() => (fill.style.width = pct(c.best_score))));
    } else {
      card.append(el("p", "v-note", c.verdict === "not claimed" ? "The note does not claim this step, so there is " +
        "nothing to check." : "The claim reader gave no valid answer for this step."));
    }
    box.append(card);
  });
  // the note again, with the checked lines marked in place
  const pre = $("#note");
  pre.innerHTML = "";
  for (const part of d.marked) {
    if (part.check === undefined) {
      pre.append(document.createTextNode(part.text));
      continue;
    }
    const c = d.checks[part.check];
    const removed = c.verdict === "removed";
    pre.append(el(removed ? "del" : "mark", `q ${c.verdict}`, part.text),
      el("span", `qtag ${c.verdict}`, removed ? "✕ not in the video" : `✓ seen in frame ${c.best_frame + 1}`));
  }
  // bring the first struck line into view inside the note (with nothing struck the note stays at the top)
  const first = pre.querySelector("del.q");
  pre.scrollTop = first ? first.getBoundingClientRect().top - pre.getBoundingClientRect().top + pre.scrollTop -
    pre.clientHeight / 3 : 0;
}

function drawTimings(d) {
  const t = d.timings;
  const total = Object.values(t).reduce((a, b) => a + b, 0);
  $("#timings").textContent = (REPLAY ? "Recorded run · " : "") +
    `Steps ${t.steps} s · frames ${t.frames} s · note ${t.note} s · claims ${t.claims} s · frame check ${t.check} s` +
    ` · ${Math.round(total)} s in total on ${d.machine}` + (REPLAY ? "" : ", nothing sent anywhere");
}

init();
