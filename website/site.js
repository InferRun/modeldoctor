const $ = (selector) => document.querySelector(selector);
const nav = $("#nav");
function menu(open) {
  nav.classList.toggle("open", open);
  $("#menu").setAttribute("aria-expanded", open);
}
$("#menu").onclick = () => menu(!nav.classList.contains("open"));
nav.onclick = () => menu(false);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") menu(false);
});
document.addEventListener("click", (e) => {
  if (!e.target.closest("header")) menu(false);
});
function switcher(selector, update) {
  const buttons = document.querySelectorAll(selector + " button");
  buttons.forEach(
    (b, i) =>
      (b.onclick = () => {
        buttons.forEach((x) => x.setAttribute("aria-pressed", x === b));
        update(i);
      }),
  );
  buttons[0].click();
}
// All examples are local illustrations. Selecting a scenario never sends traffic.
const scenarios = [
  {
    tool: "Endpoint diagnostics",
    question: "Can the endpoint handle the request?",
    procedure:
      "Probe the same chat endpoint with a text prompt and an image. Inspect the response before you start a load test.",
    rows: [
      ["Text chat", "POST /v1/chat/completions", "200 OK"],
      ["Vision", "POST /v1/chat/completions", "400 Bad Request"],
    ],
    finding:
      "Text works. The image request returned “unsupported content type”. Check the model’s vision support and the image payload before changing capacity.",
  },
  {
    tool: "GuideLLM / Load sweep",
    question: "How much traffic fits the latency budget?",
    procedure:
      "Increase load in steps. For this workload, the target is a 95th percentile time to first token below 500 ms.",
    rows: [
      ["4 requests/s", "p95 TTFT", "210 ms"],
      ["8 requests/s", "p95 TTFT", "380 ms"],
      ["12 requests/s", "p95 TTFT", "720 ms"],
    ],
    finding:
      "8 requests/s is the highest tested rate within budget. Try smaller steps between 8 and 12 to narrow the capacity estimate.",
  },
  {
    tool: "Vegeta / HTTP load",
    question: "What does the gateway add?",
    procedure:
      "Send the same payload at a fixed request rate to the direct service and the gateway. Compare HTTP status codes and tail latency.",
    rows: [
      ["Direct", "p99 response time", "430 ms"],
      ["Gateway", "p99 response time", "610 ms"],
    ],
    finding:
      "The gateway path adds 180 ms at p99 in this test. Check proxy queues and retries, then repeat the test with the same backend.",
  },
  {
    tool: "EvalScope / KV cache",
    question: "Does offloading help long prompts?",
    procedure:
      "Hold prompt length and concurrency constant. Compare the same model with the native KV cache and an offload backend such as LMCache.",
    rows: [
      ["Native", "Mean TTFT", "1,240 ms"],
      ["LMCache", "Mean TTFT", "810 ms"],
    ],
    finding:
      "The first token arrived 430 ms earlier with offloading. Check decode speed and cache pressure before choosing a backend.",
  },
  {
    tool: "AIPerf / Load balancing",
    question: "Do repeated prefixes reach a warm replica?",
    procedure:
      "Replay requests that share a long system prompt across replicas. Compare round-robin routing with a prefix-aware Higress policy.",
    rows: [
      ["Round robin", "Prefix hit rate", "31%"],
      ["Prefix-aware", "Prefix hit rate", "78%"],
    ],
    finding:
      "The hit rate rose by 47 percentage points. Inspect per-replica queues to check whether cache reuse came at the cost of uneven load.",
  },
];
switcher(".modes", (i) => {
  const data = scenarios[i];
  for (const key of ["tool", "question", "procedure", "finding"]) $("#" + key).textContent = data[key];
  $("#measurements").replaceChildren(
    ...data.rows.map((row) => {
      const line = document.createElement("div");
      for (const entry of row) {
        const span = document.createElement("span");
        span.textContent = entry;
        line.append(span);
      }
      return line;
    }),
  );
});

const series = [
  ["ms", [68, 82, 110, 155, 228, 360], [72, 97, 134, 198, 302, 480]],
  ["tok/s", [43, 151, 278, 491, 832, 1200], [42, 143, 259, 447, 690, 960]],
  ["%", [0, 0, 0, 0.1, 0.2, 0.4], [0, 0, 0.1, 0.3, 0.6, 1.2]],
];
const concurrency = $("select");
let metric = 0;
function report() {
  const [unit, current, base] = series[metric],
    index = concurrency.selectedIndex;
  const x = (i) => 48 + 89 * i,
    y = (v) => 170 - (142 * v) / Math.max(...current, ...base);
  const fmt = (v) => v + (unit === "%" ? "" : " ") + unit;
  const change =
    metric === 2
      ? (current[index] - base[index]).toFixed(1) + " pp"
      : ((current[index] / base[index] - 1) * 100).toFixed(1) + "%";
  $(".value").innerHTML =
    fmt(current[index]) +
    "<span>Baseline " +
    fmt(base[index]) +
    " · " +
    (current[index] > base[index] ? "+" : "") +
    change +
    "</span>";
  const delta = Math.abs(current[index] - base[index]);
  const insight = [
    "The first token arrives " +
      delta +
      " ms sooner. Check time per output token separately to assess streaming speed.",
    "The candidate generates " +
      delta +
      " more tokens per second. Check the error rate at the same load before choosing a version.",
    delta === 0
      ? "Neither run recorded a failed request. Try a higher concurrency to see where the versions diverge."
      : "The candidate has " +
        Math.round(delta * 10) +
        " fewer failures per 1,000 requests at this error rate.",
  ];
  $("#interpretation").textContent = "Concurrency " + concurrency.value + " · " + insight[metric];
  const plot = $("#plot");
  plot.setAttribute(
    "aria-label",
    Array.from(
      concurrency.options,
      (o, i) =>
        o.text + " concurrent requests, candidate " + fmt(current[i]) + ", baseline " + fmt(base[i]),
    ).join(". "),
  );
  let svg = "";
  for (let i = 0; i <= 4; i++) {
    const n = (Math.max(...current, ...base) * i) / 4;
    svg +=
      '<path stroke="#333741" stroke-width="1" d="M48 ' +
      y(n) +
      'h445"/><text x="39" text-anchor="end" y="' +
      (y(n) + 5) +
      '">' +
      Number(n.toFixed(2)) +
      "</text>";
  }
  for (let i = 0; i < 6; i++)
    svg +=
      '<text text-anchor="middle" x="' + x(i) + '" y="198">' + concurrency.options[i].text + "</text>";
  svg += '<path d="M' + x(index) + ' 15v155" stroke="#626879" stroke-dasharray="3 5"/>';
  for (const s of [base, current]) {
    const c = s === base ? "#979eaf" : "#86a8ff";
    svg +=
      '<polyline stroke="' +
      c +
      '" stroke-width="3" ' +
      (s === base ? 'stroke-dasharray="6 7"' : "") +
      ' points="' +
      s.map((n, i) => x(i) + "," + y(n)).join(" ") +
      '"/>';
    s.forEach(
      (n, i) =>
        (svg +=
          '<circle cx="' +
          x(i) +
          '" cy="' +
          y(n) +
          '" r="' +
          (i === index ? 6 : 3) +
          '" stroke="' +
          c +
          '" fill="#13151b" stroke-width="3"/>'),
    );
  }
  plot.innerHTML = svg;
}
switcher(".metrics", (i) => {
  metric = i;
  report();
});
concurrency.onchange = report;
let timer;
switcher(".choice", (i) => {
  clearTimeout(timer);
  $("#copy span").textContent = "Copy commands";
  $("#requirements").textContent = i
    ? "Use Helm 3.8+ and kubectl. Verify the current cluster context first. For a private registry, configure imagePullSecrets in a values file and append --values to the install command."
    : "For a single team, use Docker Compose 2.20+ and OpenSSL. Log in to the registry first. After installation, open localhost:3001 and register the first administrator.";
  $(".terminal code").textContent = [
    "git clone https://github.com/weetime/modeldoctor.git",
    "cd modeldoctor",
    "git checkout daff8e97",
    "export MD_REGISTRY=swr.cn-north-4.myhuaweicloud.com/runner",
    "export MD_VERSION=375-eed62231",
    "export RUNNER_TAG=$MD_VERSION",
    i
      ? './install.sh --mode k8s --context "$(kubectl config current-context)"'
      : "./install.sh --mode docker",
  ].join("\n");
});
$("#copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($(".terminal code").textContent);
    $("#copy span").textContent = "Copied";
  } catch {
    const range = document.createRange();
    range.selectNodeContents($(".terminal code"));
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    $("#copy span").textContent = "Selected. Copy now";
  }
  clearTimeout(timer);
  timer = setTimeout(() => ($("#copy span").textContent = "Copy commands"), 2500);
};

// A radial wireframe and a separate pulse trace, in an 800 × 645 design space.
const canvas = $("#signal"),
  ctx = canvas.getContext("2d");
const { sin, cos, PI } = Math,
  tau = PI * 2;
function trace(t) {
  const c = ctx;
  c.setTransform(canvas.width / 800, 0, 0, canvas.height / 645, 0, 0);
  c.clearRect(0, 0, 800, 645);
  c.translate(420, 324);
  const glow = c.createRadialGradient(0, 0, 5, 0, 0, 330);
  glow.addColorStop(0, "#11275450");
  glow.addColorStop(0.55, "#2956ed1a");
  glow.addColorStop(1, "#07080a00");
  c.fillStyle = glow;
  c.fillRect(-400, -320, 800, 645);
  function line(points, color, width = 1) {
    c.beginPath();
    points.forEach(([x, y]) => c.lineTo(x, y));
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  function ring(r, start, end, col, width = 1) {
    c.beginPath();
    c.arc(0, 0, r, start, end);
    c.strokeStyle = col;
    c.lineWidth = width;
    c.stroke();
  }
  for (let x = -368; x <= 368; x += 16)
    for (let y = -288; y <= 288; y += 16) {
      c.fillStyle = "rgba(117,155,248," + Math.max(0, 0.28 - Math.hypot(x, y) * 0.00071) + ")";
      c.fillRect(x, y, 1.35, 1.35);
    }
  for (const r of [80, 156, 245, 278]) ring(r, 0, tau, "#88abff20");
  for (let j = 0; j < 180; j++) {
    const a = (j * tau) / 180,
      r = j % 15 === 0 ? 263 : j % 5 === 0 ? 269 : 273;
    line(
      [
        [r * cos(a), r * sin(a)],
        [278 * cos(a), 278 * sin(a)],
      ],
      j % 15 === 0 ? "#a1bfffa6" : "#83a6ff51",
    );
  }
  for (const [a, b] of [
    [0.23, 0.74],
    [1.78, 2.26],
    [3.9, 4.54],
    [5.6, 6.12],
  ])
    ring(279, a, b, "#79a3ff9c", 1.5);
  for (let i = 0; i < 4; i++) {
    const a = PI / 4 + (i * PI) / 2,
      x = 302 * cos(a),
      y = 302 * sin(a);
    line(
      [
        [x - 5, y],
        [x + 5, y],
      ],
      "#96b8ff94",
    );
    line(
      [
        [x, y - 5],
        [x, y + 5],
      ],
      "#96b8ff94",
    );
  }
  // Nested undulating orbits give the signal depth without a video asset.
  c.globalCompositeOperation = "lighter";
  for (let j = 0; j < 96; j++) {
    const v = j / 95;
    c.beginPath();
    for (let i = 0; i <= 300; i++) {
      const a = (tau * i) / 300;
      const radius =
        108 +
        v * 104 +
        22 * sin(3 * a + 5 * v + t) +
        16 * cos(5 * a - 3 * v - t * 0.6) +
        13 * sin(2 * a + v * 8);
      const xx = radius * cos(a) + 15 * sin(a * 3 + v * 5 + t),
        yy = radius * sin(a) + 14 * cos(4 * a - 6 * v + t);
      c.lineTo(xx, yy);
    }
    c.strokeStyle = "rgba(55,105,255," + (0.18 + 0.27 * (0.5 + 0.5 * sin(9 * v + t))) + ")";
    c.lineWidth = 0.88;
    c.stroke();
  }
  for (let i = 0; i < 1050; i++) {
    const a = i * 2.39996 + t * 0.15,
      r = 166 + 86 * sin(i * 43.11 + sin(a * 3)) + 12 * cos(i * 4.7);
    c.fillStyle = i % 9 ? "#789bff80" : "#c6d7ffcc";
    c.fillRect(r * cos(a), r * sin(a), i % 9 ? 1.1 : 2, i % 9 ? 1.1 : 2);
  }
  c.globalCompositeOperation = "source-over";
  const wave = [
    [-364, 0],
    [-157, 0],
    [-132, -12],
    [-115, 0],
    [-84, 0],
    [-69, 19],
    [-48, -44],
    [-30, 41],
    [-4, -115],
    [19, 82],
    [39, -20],
    [53, 0],
    [78, 0],
    [100, -25],
    [118, 0],
    [350, 0],
  ];
  const g = c.createLinearGradient(-364, 0, 350, 0);
  for (const [pos, col] of [
    [0, "#739aff00"],
    [0.25, "#a6c7ff"],
    [0.5, "#ffffff"],
    [0.76, "#a6c7ff"],
    [1, "#739aff00"],
  ])
    g.addColorStop(pos, col);
  c.lineJoin = "round";
  c.shadowColor = "#759eff";
  c.shadowBlur = 5;
  line(wave, g, 3.1);
  for (const x of [-157, 158]) {
    c.beginPath();
    c.arc(x, 0, 4.6, 0, tau);
    c.fillStyle = "#ffffff";
    c.fill();
  }
  c.shadowBlur = 0;
}
const reduce = matchMedia("(prefers-reduced-motion: reduce)");
let last = 0,
  frame,
  visible = false;
function animate(now) {
  if (now - last > 60) {
    trace(now * 0.00032);
    last = now;
  }
  frame = requestAnimationFrame(animate);
}
function refresh() {
  cancelAnimationFrame(frame);
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = canvas.clientWidth * scale;
  canvas.height = canvas.clientHeight * scale;
  trace(last * 0.00032);
  if (!reduce.matches && visible && !document.hidden) frame = requestAnimationFrame(animate);
}
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  refresh();
}).observe(canvas);
new ResizeObserver(refresh).observe(canvas);
reduce.addEventListener("change", refresh);
document.addEventListener("visibilitychange", refresh);
