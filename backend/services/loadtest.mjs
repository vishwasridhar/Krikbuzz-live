// Run: node loadtest.mjs https://your-backend-link   (Node 22 or newer)
const BASE = (process.argv[2] || "http://localhost:5000").replace(/\/$/, "");
const N = 50, SECONDS = Number(process.env.SECONDS || 60);
const WS = BASE.replace(/^http/, "ws") + "/ws?matchId=demo&since=";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(path, body) {
  const res = await fetch(BASE + path, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

async function login(i) {
  const user = { email: `load${i}@example.com`, password: "LoadTest#123", name: `Load ${i}` };
  await post("/api/auth/signup", user); // fails harmlessly if the user exists
  const r = await post("/api/auth/login", user);
  if (!r.data.token) throw new Error(`user ${i}: HTTP ${r.status}`);
}

let nested = 0;
function connect(since) {
  const c = { seen: new Map(), order: [], closed: false };
  c.ws = new WebSocket(WS + since);
  c.ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type !== "ball") return;
    const seq = m.seq ?? m.data?.seq;
    if (m.seq === undefined) nested++;
    c.order.push(seq);
    c.seen.set(seq, Date.now());
  };
  c.ws.onclose = () => (c.closed = true);
  c.ws.onerror = () => (c.closed = true);
  return c;
}

let failed = false;
const check = (ok, text) => { console.log(ok ? "PASS" : "FAIL", text); failed ||= !ok; };

const logins = await Promise.allSettled(Array.from({ length: N }, (_, i) => login(i)));
const bad = logins.filter((r) => r.status === "rejected");
check(!bad.length, `logins ${N - bad.length}/${N} ${bad[0]?.reason.message || ""}`);

const history = await (await fetch(BASE + "/api/matches/demo/balls?since=0")).json();
const since = history.balls.reduce((max, b) => Math.max(max, b.seq), 0);

const clients = Array.from({ length: N }, () => connect(since));
const dropper = connect(since);
await sleep((SECONDS * 1000) / 3);
dropper.ws.close();
const last = dropper.order.at(-1) ?? since;
await sleep((SECONDS * 1000) / 3);
const again = connect(last);
await sleep((SECONDS * 1000) / 3);

// Ignore balls from the last 2 seconds, which may still be arriving.
const cutoff = Date.now() - 2000;
const first = new Map();
for (const c of clients)
  for (const [seq, t] of c.seen) first.set(seq, Math.min(t, first.get(seq) ?? t));
const seqs = [...first].filter(([, t]) => t < cutoff).map(([s]) => s).sort((a, b) => a - b);
let missed = 0, spread = 0, gap = 0;
for (const c of clients)
  for (const s of seqs) {
    if (!c.seen.has(s)) missed++;
    else spread = Math.max(spread, c.seen.get(s) - first.get(s));
  }
for (let i = 1; i < seqs.length; i++) gap = Math.max(gap, first.get(seqs[i]) - first.get(seqs[i - 1]));

check(!clients.some((c) => c.closed), "all 50 sockets stayed connected");
check(seqs.length > 1 && !missed, `${seqs.length} balls, ${missed} missed deliveries`);
check(seqs.length > 1 && spread < 1000, `slowest client was ${spread} ms behind the fastest`);
check(seqs.length > 1 && gap <= 3000, `longest wait between balls ${gap} ms`);
const replay = seqs.filter((s) => s > last);
const got = again.order.filter((s) => replay.includes(s));
check(replay.length > 0 && got.join() === replay.join(), `reconnect got ${got.length}/${replay.length} balls in order`);
check(!nested, "seq is at the top level of each ball message");
process.exit(failed ? 1 : 0);
