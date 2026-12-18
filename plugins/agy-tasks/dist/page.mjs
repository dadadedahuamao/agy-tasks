// src/service/page.ts
import { timingSafeEqual } from "node:crypto";
import { readFile as readFile2 } from "node:fs/promises";
import { createServer } from "node:http";
import os2 from "node:os";
import path3 from "node:path";
import { fileURLToPath } from "node:url";

// src/service/files.ts
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
var dataDir = () => path.resolve(process.env.AGY_TASKS_HOME || path.join(os.homedir(), ".agy-tasks"));
var socketPath = (dir) => {
  const id = createHash("sha256").update(path.resolve(dir).toLowerCase()).digest("hex").slice(0, 16);
  return process.platform === "win32" ? `\\\\.\\pipe\\agy-tasks-${id}` : path.join(os.tmpdir(), `agy-tasks-${id}.sock`);
};
var pause = (ms) => new Promise((r) => setTimeout(r, ms));
async function secret(dir) {
  const file = path.join(dir, "token");
  const read = () => readFile(file, "utf8").then((s) => s.trim(), () => "");
  const old = await read();
  if (old) return old;
  await mkdir(dir, { recursive: true });
  await writeFile(file, randomBytes(24).toString("hex"), { flag: "wx", mode: 384 }).catch(() => {
  });
  for (let i = 0; i < 20; i++) {
    const s = await read();
    if (s.length === 48) return s;
    await pause(25);
  }
  throw new Error("无法读取任务看板的数据目录");
}

// src/service/wire.ts
import { spawn, spawnSync } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir as mkdir2 } from "node:fs/promises";
import { connect as dial } from "node:net";
import path2 from "node:path";
function scriptBuildId(file) {
  try {
    return createHash2("sha256").update(readFileSync(file)).digest("hex").slice(0, 8);
  } catch {
    return void 0;
  }
}
function launchBreakawayDaemon(exe2, argv, cwd) {
  if (process.platform !== "win32" || process.env.AGY_TASKS_AGY || process.env.AGY_TASKS_HOME || process.env.AGY_TASKS_GEMINI) return false;
  try {
    const cmdLine = [exe2, ...argv].map((s) => `"${s.replace(/"/g, '\\"')}"`).join(" ");
    const ps = [
      "$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }",
      "$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:AT_CMD; CurrentDirectory = $env:AT_CWD; ProcessStartupInformation = $si }",
      "if ($r.ReturnValue -ne 0) { exit 1 }"
    ].join("; ");
    const res = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", ps], {
      env: { ...process.env, AT_CMD: cmdLine, AT_CWD: cwd },
      windowsHide: true,
      timeout: 5e3
    });
    return res.status === 0;
  } catch {
    return false;
  }
}
function lines(s, fn) {
  let buf = "";
  s.setEncoding("utf8");
  s.on("data", (d) => {
    buf += d;
    const parts = buf.split("\n");
    buf = parts.pop();
    for (const x of parts) {
      if (!x.trim()) continue;
      let m;
      try {
        m = JSON.parse(x);
      } catch {
        continue;
      }
      fn(m);
    }
  });
}
var pause2 = (ms) => new Promise((r) => setTimeout(r, ms));
var failure = (e) => Object.assign(new Error(e.message), { code: e.code });
var newer = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(/[.-]/).map((n) => parseInt(n) || 0));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return (x[i] ?? 0) > (y[i] ?? 0);
  return false;
};
var Wire = class {
  dir;
  script;
  version;
  ready;
  waits = /* @__PURE__ */ new Map();
  id = 0;
  closed = false;
  /** 后台最近一次意外退出的时间 */
  lostAt = 0;
  resume = false;
  constructor(dir, script, version) {
    this.dir = dir;
    this.script = script;
    this.version = version;
  }
  async call(method, params = {}) {
    const { socket } = await this.link();
    return this.send(socket, method, params);
  }
  close() {
    this.closed = true;
    void this.ready?.then((l) => l.socket.destroy(), () => {
    });
  }
  send(socket, method, params) {
    return new Promise((ok, no) => {
      const n = ++this.id;
      this.waits.set(n, { ok, no });
      socket.write(JSON.stringify({ id: n, method, params }) + "\n");
    });
  }
  link() {
    const p = this.ready ??= this.open();
    p.catch(() => this.ready === p && (this.ready = void 0));
    return p;
  }
  async open() {
    const build = scriptBuildId(this.script);
    const found = await this.reach();
    if (found) {
      const outdated = newer(this.version, found.hello.version) || !!build && found.hello.build !== build;
      if (!outdated || found.hello.busy) return found;
      await this.send(found.socket, "quit", {}).catch(() => {
      });
      found.socket.destroy();
      for (let i = 0; i < 50 && await this.reach(true); i++) await pause2(100);
    }
    await mkdir2(this.dir, { recursive: true });
    const argv = [this.script, this.dir, ...this.resume ? ["--resume"] : []];
    if (!launchBreakawayDaemon(process.execPath, argv, this.dir)) {
      spawn(process.execPath, argv, { detached: true, stdio: "ignore", windowsHide: true, cwd: this.dir }).on("error", () => {
      }).unref();
    }
    for (let i = 0; i < 100; i++) {
      await pause2(50 + i * 2);
      const l = await this.reach();
      if (l) return l;
    }
    throw failure({ message: "任务看板的后台没有启动成功", code: "unavailable" });
  }
  /**
   * agy 关闭会话时，可能连同由这个会话启动的后台一起结束。还开着的会话在这里接管，并接着执行被打断的任务。
   * 稍等一下再接管：整个客户端正在退出时，这个进程也很快会结束
   */
  async takeOver() {
    if (this.closed || Date.now() - this.lostAt < 3e4) return;
    this.lostAt = Date.now();
    this.resume = true;
    await pause2(800 + Math.random() * 400);
    if (!this.closed) await this.link().catch(() => {
    });
    this.resume = false;
  }
  async reach(probe = false) {
    const token2 = await secret(this.dir);
    return new Promise((ok) => {
      const socket = dial(socketPath(this.dir));
      socket.on("error", () => ok(void 0));
      socket.on("close", () => {
        ok(void 0);
        if (probe) return;
        void this.ready?.then((l) => {
          if (l.socket !== socket) return;
          this.ready = void 0;
          for (const w of this.waits.values()) w.no(failure({ message: "任务看板的后台没有响应", code: "unavailable" }));
          this.waits.clear();
          void this.takeOver();
        }, () => {
        });
      });
      socket.on("connect", () => {
        if (probe) {
          ok({ socket, hello: { version: "", busy: false } });
          return void socket.destroy();
        }
        socket.write(JSON.stringify({ hello: { token: token2, version: this.version } }) + "\n");
      });
      if (!probe)
        lines(socket, (m) => {
          if (m.hello) return ok({ socket, hello: m.hello });
          const w = this.waits.get(m.id);
          this.waits.delete(m.id);
          if (m.error) w?.no(failure(m.error));
          else w?.ok(m.result);
        });
    });
  }
};
var daemonScript = (dist2) => path2.join(dist2, "daemon.mjs");

// src/service/page.ts
var dist = path3.dirname(fileURLToPath(import.meta.url));
var wire = new Wire(dataDir(), daemonScript(dist), "1.6.1");
process.chdir(os2.homedir());
var { ANTIGRAVITY_SIDECAR_WEB_PORT: port, ANTIGRAVITY_SIDECAR_UI_TOKEN: pass = "", ANTIGRAVITY_LS_ADDRESS: address, ANTIGRAVITY_CSRF_TOKEN: token, ANTIGRAVITY_AGENTAPI_EXE: exe } = process.env;
var MAX_BODY = 4 << 20;
var HEARTBEAT = 3e3;
var HOLD = 2e4;
var log = (m) => console.log(`[agy-tasks] ${m}`);
if (!Number(port) || !address || !token || !pass) {
  console.error("[agy-tasks] 缺少客户端提供的连接信息，这个程序只能由 Antigravity 客户端启动");
  process.exit(1);
}
var holding = 0;
var seenAt = 0;
var same = (given) => {
  const [a, b] = [Buffer.from(given), Buffer.from(pass)];
  return a.length === b.length && timingSafeEqual(a, b);
};
async function bodyOf(q) {
  const parts = [];
  let size = 0;
  for await (const d of q) {
    size += d.length;
    if (size > MAX_BODY) return void 0;
    parts.push(d);
  }
  return Buffer.concat(parts).toString("utf8");
}
var server = createServer(async (q, r) => {
  r.setHeader("Cache-Control", "no-store");
  r.setHeader("X-Content-Type-Options", "nosniff");
  r.setHeader("Referrer-Policy", "no-referrer");
  try {
    const url = new URL(q.url ?? "/", "http://localhost");
    if (!same(String(q.headers["x-sidecar-token"] ?? url.searchParams.get("token") ?? ""))) return void r.writeHead(401).end();
    if (q.method === "GET" && url.pathname === "/") {
      r.setHeader("Content-Type", "text/html; charset=utf-8");
      r.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'");
      return void r.end(await readFile2(path3.join(dist, "board.html")));
    }
    if (q.method === "POST" && url.pathname === "/hold") {
      holding++;
      const timer = setTimeout(() => r.writeHead(204).end(), HOLD);
      r.on("close", () => {
        clearTimeout(timer);
        holding--;
        seenAt = Date.now();
      });
      return void beat();
    }
    if (q.method !== "POST" || url.pathname !== "/call") return void r.writeHead(404).end();
    const text = await bodyOf(q);
    if (text === void 0) return void r.writeHead(413).end();
    let out;
    try {
      const m = JSON.parse(text);
      if (String(m.method).startsWith("client.")) throw new Error("不支持的操作 " + m.method);
      out = { value: await wire.call(String(m.method), m.params ?? {}) ?? null };
    } catch (e) {
      const { message, code } = e;
      out = { error: { message, code } };
    }
    r.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(out));
  } catch (e) {
    console.error("[agy-tasks] 处理页面请求失败：" + e.message);
    if (r.headersSent) r.end();
    else r.writeHead(500).end();
  }
});
server.on("error", (e) => {
  console.error("[agy-tasks] 看板页面没有启动成功：" + e.message);
  process.exit(1);
});
server.listen(Number(port), "127.0.0.1", () => log(`看板页面已启动，端口 ${port}`));
var failed = false;
async function beat() {
  try {
    await wire.call("client.hello", { address, token, exe, page: holding ? Date.now() : seenAt });
    if (failed) log("已重新连接后台");
    failed = false;
  } catch (e) {
    if (!failed) console.error("[agy-tasks] 连接后台失败：" + e.message);
    failed = true;
  }
}
void beat();
setInterval(() => void beat(), HEARTBEAT);
for (const sig of ["SIGINT", "SIGTERM"])
  process.on(sig, () => {
    wire.close();
    process.exit(0);
  });
