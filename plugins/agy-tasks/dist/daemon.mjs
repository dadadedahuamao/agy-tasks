var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// src/service/daemon.ts
import { createHash as createHash3, timingSafeEqual as timingSafeEqual2 } from "node:crypto";
import { readFileSync } from "node:fs";
import { appendFile, mkdir as mkdir7, rm as rm6, stat as stat7 } from "node:fs/promises";
import { createServer as createServer3 } from "node:net";
import path13 from "node:path";

// src/service/api.ts
import path9 from "node:path";

// src/shared/util.ts
var DAY = 864e5;
var code = (t) => "AGY-" + String(t.no).padStart(3, "0");
var plain = (s2) => s2.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/^(#+|[-*+])\s+/gm, "").replace(/\*\*|`/g, "");
var findProjects = (list2, q) => {
  const k = q.trim().toLowerCase();
  const rank = (p) => {
    const i = p.name.toLowerCase().indexOf(k);
    return i === 0 ? 0 : i > 0 ? 1 : p.dir?.toLowerCase().includes(k) ? 2 : 3;
  };
  return [0, 1, 2].flatMap((n) => list2.filter((p) => rank(p) === n));
};

// src/service/service.ts
import { randomUUID as randomUUID2 } from "node:crypto";

// src/shared/prompt.ts
var FIXED_RULE = `按我的要求核对对象和数量，信息不足时只问缺口。
使用 Agy Tasks 任务看板的 create_task 逐项建单，按下方项目和默认状态执行，权限默认沿用看板默认设置（不额外传 access 降级），单项另有要求时以该项为准。
标题写对象和目标，描述用一句话写清交付物和必要约束。
建单时不查库、不搜代码、不预设结论，分析和方案留到任务执行时完成。`;
function normalizeDisplayPath(raw) {
  return raw ? raw.replace(/\\/g, "/").replace(/\/+$/, "") : "";
}
function buildPromptText(input) {
  const projectTarget = normalizeDisplayPath(input.projectPath) || input.projectName || "当前会话项目";
  const settings = [`项目：${projectTarget}`, `默认状态：${input.status}（${input.status === "执行中" ? "立即执行，run=true" : "仅保存，run=false"}）`];
  if (input.imageCount > 0) settings.push(`请先读取全部 ${input.imageCount} 张图片`);
  const request = input.request.trim() || (input.imageCount ? "请根据图片内容建单。" : "");
  return [FIXED_RULE, settings.join(" · "), "", `需求：${request}`].join("\n");
}

// src/service/service.ts
import { stat as stat6 } from "node:fs/promises";
import os5 from "node:os";
import path8 from "node:path";
import { pathToFileURL as pathToFileURL2 } from "node:url";

// src/service/acp.ts
import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
var AgyError = class extends Error {
  code;
  constructor(message, code2) {
    super(message);
    this.code = code2;
  }
};
var MISSING = "没有找到 agy 命令行，任务无法执行。";
var exists = (f) => access(f).then(() => true, () => false);
async function locate(env = process.env) {
  const given = env.AGY_TASKS_AGY;
  if (given && await exists(given)) return /\.m?js$/.test(given) ? [process.execPath, given] : [given];
  const win = process.platform === "win32";
  const own = win ? [env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "agy", "bin")] : [path.join(os.homedir(), ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  for (const dir2 of [...own, ...(env.PATH ?? env.Path ?? "").split(path.delimiter)]) {
    const file2 = dir2 && path.join(dir2, win ? "agy.exe" : "agy");
    if (file2 && await exists(file2)) return [file2];
  }
  return void 0;
}
var cleanEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !/^(ANTIGRAVITY|AGY|GEMINI_CLI|JETSKI)_(?!TASKS_)/i.test(k)));
var TIMEOUT = 6e4;
var connect = async (cwd, full) => {
  const cmd = await locate();
  if (!cmd) throw new AgyError(MISSING);
  const p = spawn(cmd[0], [...cmd.slice(1), "acp", ...full ? ["--dangerously-skip-permissions"] : []], { cwd, env: cleanEnv(), windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  const waits = /* @__PURE__ */ new Map();
  const heard = [];
  const gone = [];
  let id = 0;
  let closing = false;
  let ended = false;
  let tail = "";
  const end = (why) => {
    if (ended) return;
    ended = true;
    for (const w of waits.values()) {
      clearTimeout(w.timer);
      w.no(new AgyError(why));
    }
    waits.clear();
    if (!closing) for (const fn of gone) fn(why);
  };
  p.on("error", (e) => end("agy 启动失败：" + e.message));
  p.on("exit", (code2) => end(`agy 意外退出${code2 ? `（代码 ${code2}）` : ""}${tail ? "：" + tail.trim().split("\n").at(-1).slice(0, 300) : ""}`));
  p.stdin.on("error", () => {
  });
  p.stderr.setEncoding("utf8").on("data", (d) => tail = (tail + d).slice(-2e3));
  let buf = "";
  p.stdout.setEncoding("utf8").on("data", (d) => {
    buf += d;
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line2 = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line2) continue;
      let m;
      try {
        m = JSON.parse(line2);
      } catch {
        continue;
      }
      if (m.method) {
        for (const fn of heard) fn(m);
        continue;
      }
      const w = waits.get(m.id);
      if (!w) continue;
      waits.delete(m.id);
      clearTimeout(w.timer);
      if (m.error) w.no(new AgyError([m.error.message ?? "请求失败", typeof m.error.data === "string" ? m.error.data : m.error.data?.details].filter(Boolean).join("："), m.error.code));
      else w.ok(m.result);
    }
  });
  const send = (o) => void (!ended && p.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...o }) + "\n"));
  const link = {
    call: (method, params = {}, timeout = TIMEOUT) => new Promise((ok, no) => {
      if (ended) return no(new AgyError("agy 已经退出"));
      const n = ++id;
      const timer = timeout ? setTimeout(() => {
        waits.delete(n);
        no(new AgyError("agy 没有响应"));
      }, timeout) : void 0;
      waits.set(n, { ok, no, timer });
      send({ id: n, method, params });
    }),
    tell: (method, params) => send({ method, params }),
    listen: (fn) => void heard.push(fn),
    answer: (n, result) => send({ id: n, result }),
    refuse: (n) => send({ id: n, error: { code: -32601, message: "not supported" } }),
    lost: (fn) => void gone.push(fn),
    close: () => new Promise((ok) => {
      closing = true;
      if (ended || p.exitCode !== null) return ok();
      const timer = setTimeout(() => p.kill(), 5e3);
      p.once("exit", () => {
        clearTimeout(timer);
        ok();
      });
      p.stdin.end();
    })
  };
  try {
    await link.call("initialize", { protocolVersion: 1, clientInfo: { name: "agy-tasks", title: "Agy Tasks", version: "1.5.0" }, clientCapabilities: { elicitation: { form: {} } } }, 3e4);
  } catch (e) {
    void link.close();
    throw e;
  }
  return link;
};

// src/service/client.ts
import { execFile as execFile3 } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, mkdir, rename, rm as rm2, stat as stat3 } from "node:fs/promises";
import path5 from "node:path";
import { pathToFileURL } from "node:url";

// src/service/folders.ts
import { execFile as execFile2, spawn as spawn3 } from "node:child_process";
import { readdir, readFile as readFile2, stat as stat2 } from "node:fs/promises";
import os4 from "node:os";
import path4 from "node:path";
import { fileURLToPath } from "node:url";

// src/service/talks.ts
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";
import os3 from "node:os";
import path3 from "node:path";

// src/service/hub.ts
import { spawn as spawn2 } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { createServer } from "node:net";
import os2 from "node:os";
import path2 from "node:path";
var NoHub = class extends Error {
};
var START = 2e4;
var IDLE = 1e4;
var current;
var idle;
var pause = (ms) => new Promise((r) => setTimeout(r, ms));
var freePort = () => new Promise((ok, no) => {
  const s2 = createServer();
  s2.on("error", no);
  s2.listen(0, "127.0.0.1", () => {
    const { port } = s2.address();
    s2.close(() => ok(port));
  });
});
async function start(gemini) {
  const cmd = await locate();
  if (!cmd) throw new NoHub("没有找到 agy 命令行");
  const port = await freePort();
  const found = path2.join(gemini, "antigravity-cli", "daemon", `hub_${port}.json`);
  await rm(found, { force: true });
  const child = spawn2(cmd[0], [...cmd.slice(1), "--hub", "--hub-port", String(port)], { cwd: os2.tmpdir(), env: cleanEnv(), windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let tail = "";
  let ended = false;
  child.stderr.setEncoding("utf8").on("data", (d) => tail = (tail + d).slice(-2e3));
  child.on("error", (e) => {
    tail = e.message;
    ended = true;
  });
  child.on("exit", () => ended = true);
  for (const end = Date.now() + START; Date.now() < end && !ended; await pause(100)) {
    const info = await readFile(found, "utf8").then(JSON.parse, () => void 0);
    if (info?.csrfToken && info.httpPort === port) return { base: `http://127.0.0.1:${port}`, token: info.csrfToken, child, found };
  }
  child.kill();
  await rm(found, { force: true }).catch(() => {
  });
  if (/flag provided but not defined|unknown flag/i.test(tail)) throw new NoHub("当前 agy 版本不支持会话归档，请先升级 agy");
  throw new Error("agy 会话服务没有启动成功" + (tail.trim() ? "：" + tail.trim().split("\n").at(-1).slice(0, 300) : ""));
}
async function stopHub() {
  clearTimeout(idle);
  const p = current;
  current = void 0;
  const hub = await p?.catch(() => void 0);
  if (!hub) return;
  if (hub.child.exitCode === null && hub.child.signalCode === null)
    await new Promise((ok) => {
      const timer = setTimeout(ok, 3e3);
      hub.child.once("exit", () => {
        clearTimeout(timer);
        ok();
      });
      hub.child.kill();
    });
  await rm(hub.found, { force: true }).catch(() => {
  });
}
async function archiveByHub(gemini, id, archived) {
  clearTimeout(idle);
  const p = current ??= start(gemini);
  try {
    const hub = await p;
    const res = await fetch(`${hub.base}/product.v1.ConversationService/UpdateConversation`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Connect-Protocol-Version": "1", "x-antigravity-csrf-token": hub.token },
      body: JSON.stringify({ conversationId: id, annotations: { archived } }),
      signal: AbortSignal.timeout(1e4)
    });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`HTTP ${res.status}：${(await res.text().catch(() => "")).trim().slice(0, 200)}`);
    return true;
  } catch (e) {
    if (current === p) await stopHub();
    throw e;
  } finally {
    if (current === p) {
      clearTimeout(idle);
      idle = setTimeout(() => void stopHub(), IDLE);
    }
  }
}

// src/service/talks.ts
var NOT_FOUND = /not[_\s-]*found|no such|does not exist/i;
async function setConversationArchived(id, archived) {
  if (await stat(file(id)).catch(() => null)) return archiveByHub(geminiDir(), id, archived);
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  if (!addr || !csrf) return false;
  const res = await fetch(`http://${addr}/product.v1.ConversationService/UpdateConversation`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Connect-Protocol-Version": "1",
      "x-antigravity-csrf-token": csrf
    },
    body: JSON.stringify({ conversationId: id, annotations: { archived } }),
    signal: AbortSignal.timeout(1e4)
  });
  if (res.status === 404) return false;
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).trim().slice(0, 200);
    throw new Error(`HTTP ${res.status}${body ? `：${body}` : ""}`);
  }
  return true;
}
async function deleteConversationByService(id) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS?.trim();
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN?.trim();
  if (!addr || !csrf) return false;
  const res = await fetch(`http://${addr}/product.v1.ConversationService/DeleteConversation`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Connect-Protocol-Version": "1",
      "x-antigravity-csrf-token": csrf
    },
    body: JSON.stringify({ conversationId: id }),
    signal: AbortSignal.timeout(1e4)
  });
  if (res.status === 404) return true;
  if (!res.ok) {
    const body = (await res.text().catch(() => "")).trim().slice(0, 200);
    if (NOT_FOUND.test(body)) return true;
    throw new Error(`HTTP ${res.status}${body ? `：${body}` : ""}`);
  }
  return true;
}
async function deleteConversationByCli(id) {
  const cmd = await locate();
  if (!cmd) return false;
  try {
    await run(cmd[0], [...cmd.slice(1), "conversations", "clean", "--yes", id]);
    return true;
  } catch (e) {
    const msg = String(e?.message ?? e);
    if (NOT_FOUND.test(msg)) return true;
    throw new Error(`执行 agy conversations clean 失败：${msg}`);
  }
}
async function deleteConversation(id) {
  const targetId = String(id ?? "").trim();
  if (!targetId) return false;
  let cliCleaned = false;
  let cliError;
  try {
    cliCleaned = await deleteConversationByCli(targetId);
  } catch (e) {
    cliError = e;
  }
  let serviceCleaned = false;
  let serviceError;
  try {
    serviceCleaned = await deleteConversationByService(targetId);
  } catch (e) {
    serviceError = e;
  }
  if (cliCleaned || serviceCleaned) return true;
  if (cliError) throw cliError;
  if (serviceError) throw serviceError;
  return false;
}
var geminiDir = () => process.env.AGY_TASKS_GEMINI || path3.join(os3.homedir(), ".gemini");
var file = (id) => path3.join(geminiDir(), "antigravity-cli", "conversations", id + ".db");
var run = (cmd, args2, env = cleanEnv()) => new Promise((ok, no) => execFile(cmd, args2, { windowsHide: true, timeout: 2e4, env, maxBuffer: 4 << 20 }, (e, out, err) => e ? no(new Error(err.trim() || e.message)) : ok(out)));
var sh = (s2) => `'${s2.replace(/'/g, `'\\''`)}'`;
var talks = {
  async stamp(id) {
    const [db, wal] = await Promise.all([file(id), file(id) + "-wal"].map((f) => stat(f).catch(() => null)));
    return db ? { at: Math.max(db.mtimeMs, wal?.mtimeMs ?? 0), open: !!wal } : void 0;
  },
  async busy(id) {
    if (!(await this.stamp(id))?.open) return false;
    const cmd = await locate();
    if (!cmd) return false;
    const out = await run(cmd[0], [...cmd.slice(1), "conversations", "list", "--limit", "0", "--sort", "age"]).catch(() => "");
    return new RegExp(`^\\W*${id}\\b.*\\bactive\\b`, "mi").test(out);
  },
  async show(id, cwd) {
    const cmd = await locate();
    if (!cmd) throw new Error("没有找到 agy 命令行");
    const dir2 = await stat(cwd).catch(() => null) ? cwd : os3.homedir();
    if (process.platform === "win32") {
      const script = "$a = @($env:AT_ARGS -split '\\|'); Start-Process -FilePath $env:AT_EXE -ArgumentList $a -WorkingDirectory ([Management.Automation.WildcardPattern]::Escape($env:AT_DIR))";
      await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { ...cleanEnv(), AT_EXE: cmd[0], AT_ARGS: [...cmd.slice(1).map((x) => `"${x}"`), "--conversation", id].join("|"), AT_DIR: dir2 });
      return;
    }
    const line2 = `cd ${sh(dir2)} && ${cmd.map(sh).join(" ")} --conversation ${sh(id)}`;
    if (process.platform === "darwin") {
      await run("osascript", ["-e", `tell application "Terminal"
activate
do script ${JSON.stringify(line2)}
end tell`]);
      return;
    }
    for (const [term, ...args2] of [["x-terminal-emulator", "-e"], ["gnome-terminal", "--"], ["konsole", "-e"], ["xterm", "-e"]])
      if (await run("which", [term]).then(() => true, () => false)) {
        const { spawn: spawn4 } = await import("node:child_process");
        spawn4(term, [...args2, "sh", "-c", line2], { detached: true, stdio: "ignore", env: cleanEnv() }).on("error", () => {
        }).unref();
        return;
      }
    throw new Error(`没有找到终端程序。可以自己运行：agy --conversation ${id}`);
  },
  archive: (id) => setConversationArchived(id, true),
  unarchive: (id) => setConversationArchived(id, false),
  delete: (id) => deleteConversation(id),
  close: stopHub
};

// src/service/folders.ts
var norm = (p) => process.platform === "win32" ? path4.resolve(p).toLowerCase() : path4.resolve(p);
var isDir = (p) => stat2(p).then((s2) => s2.isDirectory(), () => false);
var isRepo = (p) => stat2(path4.join(p, ".git")).then(() => true, () => false);
var HIDDEN = /^(\.|\$)|^(node_modules|System Volume Information|Recovery|Config\.Msi)$/i;
var byName = (a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true, sensitivity: "base" });
var drives = async () => {
  const all = Array.from("CDEFGHIJKLMNOPQRSTUVWXYZAB", (c) => c + ":\\");
  const ok = await Promise.all(all.map((d) => Promise.race([isDir(d), new Promise((r) => setTimeout(() => r(false), 1500))])));
  return all.filter((_, i) => ok[i]).map((d) => ({ name: d.slice(0, 2), path: d, git: false }));
};
async function browse(given, added) {
  const win = process.platform === "win32";
  const text = given?.trim().replace(/^["']|["']$/g, "");
  if (!text && win) return { path: "", list: await drives() };
  const home = text?.replace(/^~(?=$|[\\/])/, os4.homedir()) ?? os4.homedir();
  const dir2 = path4.resolve(/^[a-z]:$/i.test(home) ? home + "\\" : home);
  if (!path4.isAbsolute(/^[a-z]:$/i.test(home) ? home + "\\" : home)) throw Object.assign(new Error("请填写完整的文件夹路径"), { code: "invalid_params" });
  const list2 = await readdir(dir2, { withFileTypes: true }).catch((e) => {
    throw Object.assign(new Error(e.code === "ENOENT" ? "没有这个文件夹" : e.code === "ENOTDIR" ? "这是一个文件，不是文件夹" : "没有权限打开这个文件夹"), { code: "invalid_params" });
  });
  const names = list2.filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !HIDDEN.test(d.name)).slice(0, 500);
  const rows = await Promise.all(
    names.map(async (d) => {
      const p = path4.join(dir2, d.name);
      if (d.isSymbolicLink() && !await isDir(p)) return null;
      return { name: d.name, path: p, git: await isRepo(p), added: added(p) || void 0 };
    })
  );
  const up = path4.dirname(dir2);
  return { path: dir2, parent: up === dir2 ? win ? "" : void 0 : up, git: await isRepo(dir2), added: added(dir2) || void 0, list: rows.filter((r) => !!r).sort(byName) };
}
async function clientProjects() {
  const dir2 = path4.join(geminiDir(), "config", "projects");
  const files = (await readdir(dir2).catch(() => [])).filter((f) => f.endsWith(".json"));
  const out = await Promise.all(
    files.map(async (f) => {
      try {
        const p = JSON.parse(await readFile2(path4.join(dir2, f), "utf8"));
        if (p.archived) return null;
        const roots = [];
        const walk = (v) => {
          if (!v || typeof v !== "object") return;
          for (const [k, x] of Object.entries(v)) {
            if (k === "folderUri" && typeof x === "string" && x.startsWith("file:")) {
              const local = toPath(x);
              if (local && !roots.includes(local)) roots.push(local);
            } else walk(x);
          }
        };
        walk(p.projectResources);
        return roots.length ? { id: String(p.id || f.slice(0, -5)), name: String(p.name || path4.basename(roots[0])), roots } : null;
      } catch {
        return null;
      }
    })
  );
  return out.filter((x) => !!x);
}
var toPath = (uri) => {
  try {
    return path4.resolve(fileURLToPath(uri));
  } catch {
    return void 0;
  }
};
var reveal = (file2) => new Promise((ok, no) => {
  if (process.platform === "win32") {
    spawn3("explorer.exe", [`/select,"${file2}"`], { detached: true, stdio: "ignore", windowsVerbatimArguments: true }).on("error", no).on("spawn", ok).unref();
    return;
  }
  const [cmd, ...args2] = process.platform === "darwin" ? ["open", "-R", file2] : ["xdg-open", path4.dirname(file2)];
  execFile2(cmd, args2, (e) => e ? no(new Error("打不开文件所在的文件夹")) : ok());
});
var launch = (url) => new Promise((ok, no) => {
  const [cmd, ...args2] = process.platform === "win32" ? ["rundll32.exe", "url.dll,FileProtocolHandler", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  execFile2(cmd, args2, { windowsHide: true }, (e) => e ? no(new Error("没有打开浏览器")) : ok());
});

// src/service/client.ts
var ClientGone = class extends Error {
  constructor() {
    super("没有连接到 Antigravity 客户端，请先打开客户端");
  }
};
var NotFound = class extends Error {
};
var GONE = 2e4;
var PAGE_GONE = 1e4;
var MODELS_FOR = 10 * 6e4;
var CONVERSATION = "product.v1.ConversationService";
var SERVER = "exa.language_server_pb.LanguageServerService";
var flat = (s2) => s2.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, " ").trim();
var there = (f) => stat3(f).then(() => true, () => false);
var ClientTalks = class {
  v;
  at = 0;
  models;
  gemini;
  log;
  now;
  constructor(o) {
    this.gemini = o.gemini;
    this.log = o.log ?? (() => {
    });
    this.now = o.now ?? Date.now;
  }
  get on() {
    return !!this.v && this.now() - this.at < GONE;
  }
  get page() {
    return this.on && this.now() - (this.v.page ?? 0) < PAGE_GONE;
  }
  /** 记下客户端的地址和令牌，只接受本机地址 */
  hello(v) {
    if (!/^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(String(v?.address)) || !v.token) return;
    if (v.page === void 0 && this.on && this.v?.page !== void 0) return;
    if (!this.on || this.v?.token !== v.token) this.log(`已连接 Antigravity 客户端：${v.address}`);
    if (this.v?.token !== v.token) this.models = void 0;
    this.v = { address: v.address, token: v.token, exe: v.exe, page: v.page };
    this.at = this.now();
  }
  async call(service, method, body, timeout = 2e4) {
    if (!this.on) throw new ClientGone();
    const { address: address2, token: token2 } = this.v;
    const r = await fetch(`http://${address2}/${service}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Connect-Protocol-Version": "1", "x-antigravity-csrf-token": token2 },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    }).catch((e) => {
      if (e?.name === "TimeoutError") throw new Error("Antigravity 客户端没有响应，请稍后再试");
      this.log(`连接 Antigravity 客户端失败：${e?.cause?.message ?? e?.message}`);
      this.v = void 0;
      throw new ClientGone();
    });
    const text = await r.text();
    if (r.ok) return text ? JSON.parse(text) : {};
    const why = reason(text) || `HTTP ${r.status}`;
    if (r.status === 404) throw new NotFound(why);
    throw new Error(why);
  }
  /** 找到文件夹对应的客户端项目，没有时新建一个，这样会话会排在左侧对应的项目下面 */
  async project(dir2) {
    const key = norm(dir2);
    const list2 = await clientProjects();
    const hit = list2.find((p) => norm(p.roots[0]) === key) ?? list2.find((p) => p.roots.some((r) => norm(r) === key));
    if (hit) return hit.id;
    const id = randomUUID();
    const uri = pathToFileURL(dir2).href;
    await this.call(SERVER, "CreateProject", { project: { id, name: path5.basename(dir2) || dir2, projectResources: { resources: [await isRepo(dir2) ? { gitFolder: { folderUri: uri } } : { folderUri: uri }] } } });
    this.log(`已在客户端新建项目：${path5.basename(dir2)}`);
    return id;
  }
  /** 看板的模型列表来自命令行，编号可能和客户端不同，依次按编号、编号加推理强度、名称查找 */
  async pick({ id, name, effort }) {
    const list2 = await this.catalog();
    const ids = [...effort ? [`${id}-${effort}`] : [], id];
    if (!list2.length) return ids;
    const byId = ids.filter((x) => list2.some((m) => m.id === x));
    if (byId.length) return byId;
    const names = [...effort ? [`${name ?? id} ${effort}`] : [], name ?? id].map(flat);
    const byName2 = names.map((n) => list2.find((m) => flat(m.name) === n)?.id).filter((x) => !!x);
    return byName2.length ? byName2 : list2.filter((m) => flat(m.name).startsWith(flat(name ?? id) + " ")).map((m) => m.id).slice(0, 1);
  }
  async catalog() {
    if (this.models && this.now() - this.models.at < MODELS_FOR) return this.models.list;
    const r = await this.call(SERVER, "GetAvailableModels", {}).catch((e) => {
      if (e instanceof ClientGone) throw e;
      this.log("读取客户端模型失败：" + e.message);
      return {};
    });
    const models = r.models ?? r.response?.models ?? {};
    const list2 = Object.entries(models).filter(([, m]) => !m?.disabled).map(([id, m]) => ({ id, name: String(m?.displayName || id) }));
    if (list2.length) this.models = { at: this.now(), list: list2 };
    return list2;
  }
  /** 新建会话并立即开始执行，依次尝试候选模型，空白表示由客户端决定。都不可用时报错，不会留下空会话 */
  async create(v) {
    for (const model of v.models)
      try {
        const r = await this.call(CONVERSATION, "CreateConversation", { title: v.title, projectId: v.project, tags: ["agy-tasks"], ...model ? { model } : {}, prompt: [{ text: v.text }] }, 6e4);
        const id = r.conversation?.id;
        if (!id) throw new Error("客户端没有返回会话编号");
        return String(id);
      } catch (e) {
        if (!/unknown model/i.test(String(e.message))) throw e;
        this.log(`客户端没有模型 ${model}`);
      }
    throw new Error("客户端里没有这个模型，请编辑任务换一个模型");
  }
  /** 以用户的身份继续会话。会话接口不能发消息，由客户端自带的 agentapi 完成 */
  async send(id, text, model) {
    if (!this.on) throw new ClientGone();
    const { exe, address: address2, token: token2 } = this.v;
    if (!exe) throw new Error("当前客户端版本不能从看板发送消息，请点「打开会话」在会话里回复");
    const env = { ...process.env, ANTIGRAVITY_LS_ADDRESS: address2, ANTIGRAVITY_CSRF_TOKEN: token2 };
    await new Promise(
      (ok, no) => execFile3(
        exe,
        ["agentapi", "send-message", "--as-user", ...model ? ["--model", model] : [], id, text],
        { env, windowsHide: true, timeout: 3e4 },
        (e, _, err) => e ? no(new Error(reason(err) || "发送没有成功")) : ok()
      )
    );
  }
  async list() {
    const r = await this.call(SERVER, "GetAllCascadeTrajectories", {});
    return new Map(
      Object.entries(r.trajectorySummaries ?? {}).map(([id, s2]) => [
        id,
        { running: !!s2.notFullyIdle || !/^$|_(IDLE|UNSPECIFIED)$/.test(String(s2.status ?? "")), waiting: !!s2.waitingSteps?.length, steps: Number(s2.stepCount) || 0 }
      ])
    );
  }
  async steps(id, from) {
    return (await this.call(SERVER, "GetCascadeTrajectorySteps", { cascadeId: id, stepOffset: from })).steps ?? [];
  }
  async rename(id, title) {
    await this.call(CONVERSATION, "UpdateConversation", { conversationId: id, annotations: { title } });
  }
  async archive(id, archived) {
    try {
      await this.call(CONVERSATION, "UpdateConversation", { conversationId: id, annotations: { archived } });
      return true;
    } catch (e) {
      if (e instanceof NotFound) return false;
      throw e;
    }
  }
  async remove(id) {
    await this.call(CONVERSATION, "DeleteConversation", { conversationId: id }).catch((e) => {
      if (!(e instanceof NotFound)) throw e;
    });
  }
  /** 两边的会话文件格式相同，只是存放的目录不同。已经转过的不再覆盖，失败时删除复制出来的文件 */
  async adopt(id) {
    if (!this.on) throw new ClientGone();
    if (!/^[\w-]+$/.test(id)) throw new Error("会话编号不正确");
    const [from, to] = ["antigravity-cli", "antigravity"].map((d) => path5.join(this.gemini(), d));
    const db = path5.join("conversations", id + ".db");
    const exists3 = () => this.call(CONVERSATION, "GetConversation", { conversationId: id }).then(() => true, (e) => {
      if (e instanceof NotFound) return false;
      throw e;
    });
    if (await exists3()) return;
    if (!await there(path5.join(from, db))) throw new Error("原来的会话已经不在，请重新执行");
    const made = [];
    try {
      await mkdir(path5.join(to, "conversations"), { recursive: true });
      for (const f of [db + "-wal", db]) {
        if (!await there(path5.join(from, f))) continue;
        const target = path5.join(to, f);
        if (await there(target)) throw new Error("客户端里已有同名的会话文件");
        const tmp = target + ".copying";
        made.push(tmp, target);
        await cp(path5.join(from, f), tmp);
        await rename(tmp, target);
      }
      const extra = path5.join("brain", id);
      if (await there(path5.join(from, extra)) && !await there(path5.join(to, extra))) {
        made.push(path5.join(to, extra));
        await cp(path5.join(from, extra), path5.join(to, extra), { recursive: true });
      }
      if (!await exists3()) throw new Error("客户端没有识别这个会话");
      this.log(`已把命令行会话转到客户端：${id}`);
    } catch (e) {
      for (const f of made) await rm2(f, { recursive: true, force: true }).catch(() => {
      });
      throw e;
    }
  }
};
function reason(text) {
  let s2 = text.trim();
  try {
    s2 = String(JSON.parse(s2).message ?? s2);
  } catch {
  }
  return s2.replace(/^[a-z_]+:\s+/, "").replace(/\s*\(error ID: \w+\)/, "").trim().slice(0, 400);
}
var OPEN = /_(GENERATING|QUEUED|PENDING|RUNNING|WAITING)$/;
var SILENT = /* @__PURE__ */ new Set(["update_focus", "task_boundary", "notify_user", "suggested_responses"]);
var kindOf = (name) => /command|shell|terminal/.test(name) ? "execute" : /write|replace|edit|delete|move|create_file|patch/.test(name) ? "edit" : /^(view|read)_(?!url|browser)/.test(name) ? "read" : void 0;
function toStep(s2, i) {
  const type = String(s2.type ?? "").replace(/^CORTEX_STEP_TYPE_/, "");
  const status = String(s2.status ?? "");
  const base = { at: Date.parse(s2.metadata?.createdAt) || 0, open: OPEN.test(status), waiting: /_WAITING$/.test(status) || !!s2.requestedInteraction, stopped: /_(CANCELED|INTERRUPTED)$/.test(status) };
  if (type === "USER_INPUT") {
    const u = s2.userInput ?? {};
    const text = String(u.userResponse || (u.items ?? []).map((x) => x.text ?? "").join("") || "");
    return { ...base, update: { sessionUpdate: "user_message_chunk", content: { type: "text", text } } };
  }
  if (type === "PLANNER_RESPONSE") {
    const text = String(s2.plannerResponse?.modifiedResponse || s2.plannerResponse?.response || "");
    return text.trim() ? { ...base, update: { sessionUpdate: "agent_message_chunk", messageId: String(i), content: { type: "text", text } } } : base;
  }
  if (type === "ERROR_MESSAGE") {
    const e = s2.errorMessage?.error ?? {};
    return { ...base, error: String(e.shortError || e.modelErrorMessage || e.userErrorMessage || "会话没有说明失败原因") };
  }
  const call = s2.metadata?.toolCall;
  if (!call?.name) return base;
  let args2 = {};
  try {
    args2 = JSON.parse(call.argumentsJson || "{}");
  } catch {
  }
  if (SILENT.has(call.name)) return { ...base, focus: typeof args2.focus === "string" ? args2.focus : void 0 };
  const file2 = args2.TargetFile ?? args2.AbsolutePath ?? args2.Path;
  const kind = kindOf(call.name);
  return { ...base, update: { sessionUpdate: "tool_call", toolCallId: String(call.id ?? i), name: call.name, kind, rawInput: args2, title: call.name, locations: kind === "edit" && typeof file2 === "string" ? [{ path: file2 }] : [] } };
}
var Track = class {
  list = [];
  sure = 0;
  async sync(client2, id, total) {
    if (total < this.sure) {
      this.list = [];
      this.sure = 0;
    }
    for (let from = this.sure; from < total; ) {
      const got = await client2.steps(id, from);
      if (!got.length) break;
      got.forEach((s2, i) => this.list[from + i] = toStep(s2, from + i));
      from += got.length;
    }
    this.list.length = Math.min(this.list.length, total);
    const open = this.list.findIndex((s2) => s2.open);
    this.sure = open < 0 ? this.list.length : open;
  }
};

// src/service/git.ts
var git_exports = {};
__export(git_exports, {
  addTree: () => addTree,
  baselineOf: () => baselineOf,
  changes: () => changes,
  head: () => head,
  removeTree: () => removeTree,
  sinceBaseline: () => sinceBaseline,
  top: () => top,
  trees: () => trees
});
import { execFile as execFile4 } from "node:child_process";
import { mkdir as mkdir2, readFile as readFile3, stat as stat4 } from "node:fs/promises";
import path6 from "node:path";
var run2 = (cwd, args2, timeout = 1e4) => new Promise(
  (ok, no) => execFile4(
    "git",
    ["-c", "core.quotepath=off", "-c", "core.longpaths=true", ...args2],
    { cwd, windowsHide: true, timeout, maxBuffer: 8 << 20, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } },
    (e, out, err) => e ? no(new Error(err.trim() || e.message)) : ok(out)
  )
);
var git = (cwd, ...args2) => run2(cwd, ["--no-optional-locks", ...args2]);
var MAX = 200;
async function lineCount(file2) {
  try {
    const s2 = await stat4(file2);
    if (!s2.isFile() || s2.size > 1 << 20) return 0;
    const t = await readFile3(file2);
    if (t.includes(0)) return 0;
    let n = 0;
    for (const b of t) if (b === 10) n++;
    return t.length && t.at(-1) !== 10 ? n + 1 : n;
  } catch {
    return 0;
  }
}
var top = (dir2) => git(dir2, "rev-parse", "--show-toplevel").then((s2) => s2.trim(), () => void 0);
async function changes(root, base) {
  try {
    const dir2 = await top(root);
    if (!dir2) return null;
    const [num, extra] = await Promise.all([
      base ? git(dir2, "diff", "--numstat", "-z", "--no-renames", base, "--") : Promise.resolve(""),
      git(dir2, "ls-files", "--others", "--exclude-standard", "-z")
    ]);
    const out = [];
    for (const rec of num.split("\0").filter(Boolean)) {
      const [add, del, ...rest] = rec.split("	");
      const p = rest.join("	");
      if (p) out.push({ path: p, add: Number(add) || 0, del: Number(del) || 0 });
    }
    for (const p of extra.split("\0").filter(Boolean).slice(0, MAX)) out.push({ path: p, add: await lineCount(path6.join(dir2, p)), del: 0 });
    return out;
  } catch {
    return null;
  }
}
var head = (root) => git(root, "rev-parse", "--verify", "HEAD").then((s2) => s2.trim(), () => void 0);
var sig = (f) => `${f.add}/${f.del}`;
var baselineOf = (list2) => Object.fromEntries(list2.slice(0, MAX).map((f) => [f.path, sig(f)]));
var sinceBaseline = (list2, baseline = {}) => list2.filter((f) => baseline[f.path] !== sig(f)).slice(0, MAX);
async function trees(root) {
  const out = await git(root, "worktree", "list", "--porcelain").catch(() => null);
  if (out === null) return null;
  return out.split(/\r?\n\r?\n/).filter((b) => b.startsWith("worktree ") && !/^(bare|prunable)/m.test(b)).map((b) => ({
    path: path6.normalize(/^worktree (.+)$/m.exec(b)[1]),
    branch: /^branch refs\/heads\/(.+)$/m.exec(b)?.[1] ?? /^HEAD (\w{7})/m.exec(b)?.[1] ?? ""
  }));
}
async function addTree(root, dir2, branch) {
  if (!await head(root)) throw new Error("仓库还没有任何提交，不能新建工作树");
  await mkdir2(path6.dirname(dir2), { recursive: true });
  const taken = async (n, p) => await stat4(p).then(() => true, () => false) || await git(root, "show-ref", "--verify", "--quiet", "refs/heads/" + n).then(() => true, () => false);
  for (let i = 1; i < 50; i++) {
    const end = i > 1 ? "-" + i : "";
    if (await taken(branch + end, dir2 + end)) continue;
    await run2(root, ["worktree", "add", "-b", branch + end, dir2 + end], 3e5);
    return { path: dir2 + end, branch: branch + end };
  }
  throw new Error(`分支 ${branch} 已经存在`);
}
async function removeTree(dir2) {
  const list2 = await trees(dir2);
  if (!list2) throw new Error("工作树已经不存在");
  await run2(list2[0].path, ["worktree", "remove", dir2], 6e4);
}

// src/service/images.ts
import { mkdir as mkdir3, readdir as readdir2, readFile as readFile4, rm as rm3, stat as stat5, writeFile } from "node:fs/promises";
import path7 from "node:path";
var NAME = /^[a-z0-9]+-[a-z0-9]+\.(png|jpg|gif|webp)$/;
var TYPE = { png: "image/png", jpg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
var THUMB = /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/;
var MAX_PARTS = 80;
var PART = 192 * 1024;
var KEEP = 864e5;
var invalid = (m) => Object.assign(new Error(m), { code: "invalid_params" });
var Images = class _Images {
  uploads = /* @__PURE__ */ new Map();
  dir;
  constructor(dir2) {
    this.dir = dir2;
  }
  static valid = (id) => typeof id === "string" && NAME.test(id);
  file(id) {
    if (!_Images.valid(id)) throw invalid("图片编号不正确");
    return path7.join(this.dir, id);
  }
  /** 单条请求有大小上限，图片分段上传。收到最后一段时返回编号 */
  async put(p) {
    const now = Date.now();
    for (const [k, u2] of this.uploads) if (now - u2.at > 12e4) this.uploads.delete(k);
    const ext = Object.keys(TYPE).find((k) => TYPE[k] === p.type);
    if (!ext || !(p.n > 0 && p.n <= MAX_PARTS) || !(p.i >= 0 && p.i < p.n) || typeof p.data !== "string") throw invalid("不支持这种图片");
    const u = this.uploads.get(p.key) ?? { at: now, parts: [] };
    if (p.i !== u.parts.length) throw invalid("图片上传中断，请重新添加");
    u.at = now;
    u.parts.push(p.data);
    this.uploads.set(p.key, u);
    if (u.parts.length < p.n) return null;
    this.uploads.delete(p.key);
    const all = u.parts.join("");
    const at = all.indexOf("\n");
    const thumb = all.slice(0, Math.max(0, at));
    if (!THUMB.test(thumb)) throw invalid("不支持这种图片");
    const id = `${now.toString(36)}-${Math.random().toString(36).slice(2, 10) || "0"}.${ext}`;
    await mkdir3(this.dir, { recursive: true });
    await writeFile(this.file(id), Buffer.from(all.slice(at + 1), "base64"));
    await writeFile(this.file(id) + ".thumb", thumb);
    return id;
  }
  /** 文件已经丢失时返回空 */
  thumb(id) {
    return readFile4(this.file(id) + ".thumb", "utf8").catch(() => null);
  }
  async read(id, i) {
    const b = await readFile4(this.file(id)).catch(() => null);
    if (!b) return null;
    return { n: Math.max(1, Math.ceil(b.length / PART)), type: TYPE[id.split(".")[1]], data: b.subarray(i * PART, (i + 1) * PART).toString("base64") };
  }
  /** 随任务说明发给 agy 的原图 */
  async load(id) {
    const b = await readFile4(this.file(id)).catch(() => null);
    return b && { mimeType: TYPE[id.split(".")[1]], data: b.toString("base64") };
  }
  /** 删除没有被引用的图片。only 只检查指定的几张，不看存放时间 */
  async clean(used, only) {
    const ids = only ?? (await readdir2(this.dir).catch(() => [])).filter(_Images.valid);
    for (const id of ids) {
      if (used.has(id)) continue;
      const f = this.file(id);
      if (!only) {
        const at = (await stat5(f).catch(() => null))?.mtimeMs;
        if (!at || Date.now() - at < KEEP) continue;
      }
      await rm3(f, { force: true });
      await rm3(f + ".thumb", { force: true });
    }
  }
};

// src/service/text.ts
var asksQuestion = (msg) => {
  const last = msg.replace(/```[\s\S]*?(```|$)/g, "").trim().split(/\n\s*\n/).at(-1);
  const s2 = last.replace(/`[^`]*`|\]\([^)]*\)|https?:\S+/g, "");
  return /[?？]/.test(s2) || WAITING.test(s2);
};
var WAITING = /(请|等待?|麻烦|需要)(你|您|先)?[^。！!；;\n]{0,24}(确认|拍板|批准|答复|回复)|(确认|拍板|同意|批准|答复|回复)(无误|通过|我)?[^。！!；;，,\n]{0,6}(后|即可)[，,\s]*(我|再|就|会|将|立刻|立即|马上|即可|开始|继续)|please (confirm|approve)|let me know|once you (confirm|approve)|waiting for your/i;
var DONE_MARK = "任务已完成";
var isMark = (s2) => s2.replace(/[\s*_`#>「」【】[\]。.!！✅]/g, "") === DONE_MARK;
function splitMark(s2) {
  const lines2 = s2.trimEnd().split("\n");
  const at = lines2.findLastIndex(isMark);
  if (at < 0 || lines2.slice(at + 1).filter((x) => x.trim()).length > 2) return { text: s2, done: false };
  return { text: lines2.filter((_, i) => i !== at).join("\n").trim(), done: true };
}

// src/service/items.ts
var cut = (s2, n) => s2.length > n ? s2.slice(0, n - 1) + "…" : s2;
var oneLine = (s2) => s2.replace(/\s+/g, " ").trim();
var MAX_FEED = 60;
var tidyPath = (file2) => (file2.startsWith("file:") ? toPath(file2) ?? file2 : file2).replace(/^\/(?=[a-z]:)/i, "").replace(/\\/g, "/");
var SCRATCH = /^.*\/\.gemini\/antigravity[\w-]*\/brain\/.*\//;
function relative(file2, root) {
  const f = tidyPath(file2);
  const r = tidyPath(root).replace(/\/+$/, "") + "/";
  return f.toLowerCase().startsWith(r.toLowerCase()) ? f.slice(r.length) : f.replace(SCRATCH, "");
}
var unlink = (s2) => s2.replace(/\[([^\]\n]+)\]\((?:file:\/\/|cci:)[^)\s]*\)/g, (_, name) => /^`.*`$/.test(name) ? name : "`" + name + "`");
var VERB = { read: "读取", search: "搜索", edit: "修改", run: "运行", web: "查阅" };
var MERGED = { read: "个文件", search: "处内容", edit: "个文件" };
var first = (o, ...keys) => {
  for (const k of keys) {
    const v = o?.[k];
    if (typeof v === "string" && v.trim()) return v;
    if (Array.isArray(v) && typeof v[0] === "string") return v[0];
  }
  return "";
};
function describe(call, root) {
  const name = String(call.name ?? "");
  const args2 = call.rawInput ?? call.args ?? {};
  if (name === "ask_question" || call.kind === "think" || call.kind === "switch_mode") return void 0;
  const files = [...(call.locations ?? []).map((l) => l.path), first(args2, "Path", "AbsolutePath", "TargetFile", "DirectoryPath", "SearchPath", "SearchDirectory")].filter((p) => typeof p === "string" && p);
  const place = files.length ? relative(files[0], root) : "";
  let kind = "other";
  let names = [];
  let target = "";
  if (call.kind === "execute") {
    kind = "run";
    target = first(args2, "CommandLine", "Command", "command") || call.title || "";
  } else if (call.kind === "edit" || call.kind === "delete" || call.kind === "move") {
    kind = "edit";
    names = files.map((f) => relative(f, root)).slice(0, call.locations?.length || 1);
  } else if (call.kind === "search" || /^(grep|find|list|search_(code|file|dir))/i.test(name)) {
    kind = "search";
    names = [first(args2, "Query", "Pattern", "SearchTerm", "query", "pattern") || place || "项目目录"];
  } else if (call.kind === "fetch" || /web|url|browser/i.test(name)) {
    kind = "web";
    target = first(args2, "Url", "URL", "url", "Urls", "query", "Query", "Task") || call.title || "";
  } else if (call.kind === "read") {
    kind = "read";
    names = [place || String(call.title ?? "")];
  } else target = String(call.title || name).replace(/^Run (?=[\w-]+$)/, "").replace(/^mcp_/, "");
  names = [...new Set(names.filter(Boolean))];
  target = cut(oneLine(target || (names.length > 1 ? `${names[0]} 等 ${names.length} ${kind === "search" ? "处" : "个文件"}` : names[0] ?? "")), 160);
  const verb = VERB[kind];
  return { kind, target, names, now: verb ? `${verb} ${target || (kind === "web" ? "网页" : "文件")}` : `使用 ${target || "工具"}` };
}
function pushFeed(run3, item) {
  run3.feed.unshift(item);
  run3.feed.length = Math.min(run3.feed.length, MAX_FEED);
}
function addActivity(run3, a, at) {
  run3.now = a.now;
  const minute = Math.floor(at / 6e4);
  const last = run3.calls.at(-1);
  if (last && last[0] === minute) last[1]++;
  else run3.calls.push([minute, 1]);
  run3.calls = run3.calls.filter(([m]) => m > minute - 12);
  const top2 = run3.feed[0];
  const unit = MERGED[a.kind];
  if (top2 && unit && top2.kind === a.kind && at - top2.at < 6e4) {
    top2.names = [.../* @__PURE__ */ new Set([...top2.names ?? [], ...a.names])].slice(-50);
    top2.at = at;
    if (top2.names.length > 1) {
      top2.text = `${VERB[a.kind]} ${top2.names.length} ${unit}`;
      top2.detail = cut(top2.names.slice(-3).map((n) => n.split("/").at(-1)).join("、"), 160);
    }
    return;
  }
  const many = unit && a.names.length > 1;
  const text = many ? `${VERB[a.kind]} ${a.names.length} ${unit}` : a.kind === "run" ? "运行命令" : a.kind === "web" ? "查阅网页" : a.kind === "other" ? a.now : `${VERB[a.kind]}${a.kind === "search" ? "内容" : "文件"}`;
  pushFeed(run3, { at, kind: a.kind, text, detail: a.kind === "other" ? void 0 : a.target || void 0, names: a.names.length ? a.names : void 0 });
}
var ends = (s2) => s2.length > 4e3 ? s2.slice(0, 2500) + "\n\n…\n\n" + s2.slice(-1400) : s2;
var UNIT = { read: ["读取", "个文件"], search: ["搜索", "次"], edit: ["修改", "次文件"], run: ["运行", "条命令"], web: ["查阅", "个网页"] };
var steps = (kind, n) => UNIT[kind] ? `${UNIT[kind][0]} ${n} ${UNIT[kind][1]}` : `执行 ${n} 步操作`;
var said = (text) => ends(unlink(splitMark(text).text.trim()));
function push(list2, m) {
  list2.push(m);
  let size2 = 0;
  const from = list2.findLastIndex((x) => (size2 += x.text.length) > 3e4) + 1;
  list2.splice(0, Math.max(from, list2.length - 60));
}
function addStep(list2, kind) {
  const last = list2.at(-1);
  if (last?.role === "tool" && last.kind === kind) {
    last.n = (last.n ?? 1) + 1;
    last.text = steps(kind, last.n);
  } else push(list2, { role: "tool", kind, n: 1, text: steps(kind, 1) });
}
var Talk = class {
  list;
  /** 这一轮最后说的话，包含完成标记 */
  text = "";
  msg;
  id;
  fresh = true;
  constructor(list2) {
    this.list = list2;
  }
  hear(chunk, id) {
    if (this.fresh || this.id !== id) {
      this.fresh = false;
      this.id = id;
      this.text = "";
      this.msg = void 0;
    }
    this.text += chunk;
    const s2 = said(this.text);
    if (this.msg) this.msg.text = s2;
    else if (s2) push(this.list, this.msg = { role: "agent", text: s2 });
  }
  /** 中间插入了操作或用户的话，之后的回复另起一条 */
  cut() {
    this.fresh = true;
  }
  user(text) {
    this.cut();
    this.text = "";
    push(this.list, { role: "user", text: cut(text, 4e3) });
  }
  step(kind) {
    this.cut();
    addStep(this.list, kind);
  }
};
function replay(updates, root) {
  const talk = new Talk([]);
  const users = [];
  for (const u of updates) {
    const text = u.content?.type === "text" ? String(u.content.text) : "";
    if (u.sessionUpdate === "user_message_chunk" && text.trim()) {
      users.push(text);
      if (users.length > 1) talk.user(text);
    } else if (u.sessionUpdate === "agent_message_chunk") talk.hear(text, u.messageId);
    else if (u.sessionUpdate === "tool_call") {
      const a = describe(u, root);
      if (a) talk.step(a.kind);
    }
  }
  return { messages: talk.list, users, last: talk.text };
}
var headline = (text) => cut(plain(unlink(splitMark(text).text)).trim().split("\n")[0], 120);
var fits = (schema) => schema?.type === "object" ? Object.entries(schema.properties ?? {}) : [];
var choices = (p) => {
  const src = p.type === "array" ? p.items ?? {} : p;
  if (src.type === "boolean") return [{ name: "是", value: true }, { name: "否", value: false }];
  return (src.oneOf ?? src.anyOf)?.map((o) => ({ name: String(o.title ?? o.const), value: o.const })) ?? src.enum?.map((v, i) => ({ name: String(src.enumNames?.[i] ?? v), value: v })) ?? [];
};
var OTHER = "_other";
var PICK = /^\(recommended\)\s*|\s*\(recommended\)$/i;
function toRequest(method, p, id, root) {
  if (method === "session/request_permission") {
    const call = p.toolCall ?? {};
    const options = p.options ?? [];
    const of = (...kinds) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean);
    const always = of("allow_always");
    const a = describe(call, root);
    const kind = a?.kind === "run" ? "command" : a?.kind === "edit" ? "file" : a?.kind === "web" || a?.kind === "read" || a?.kind === "search" ? "access" : "other";
    const args2 = call.rawInput ?? {};
    const what = kind === "command" ? first(args2, "CommandLine", "Command", "command") || call.title : kind === "access" ? a.now : kind === "file" ? a.names.join("\n") : `使用 ${a?.target || call.title || "工具"}`;
    const note2 = (call.content ?? []).map((c) => c.type === "content" && c.content?.type === "text" ? c.content.text : "").join("\n").trim();
    const choose = (o) => ({ outcome: o ? { outcome: "selected", optionId: o.optionId } : { outcome: "cancelled" } });
    return {
      request: { id, kind, what: cut(String(what ?? "").trim(), 2e3) || void 0, why: note2 ? cut(note2, 600) : void 0, cwd: first(args2, "Cwd", "cwd") || void 0, always: always ? String(always.name) : void 0 },
      decide: (d) => choose(d === "deny" ? of("reject_once", "reject_always") : d === "always" ? always ?? of("allow_once") : of("allow_once", "allow_always")),
      cancel: choose()
    };
  }
  if (method === "elicitation/create") {
    const all = fits(p.requestedSchema);
    const cancel = { action: "cancel" };
    const fields = all.filter(([k]) => !(k.endsWith(OTHER) && all.some(([q]) => q + OTHER === k)));
    if (!fields.length)
      return {
        request: { id, kind: "other", what: cut([p.message ?? "请求确认", p.url].filter(Boolean).join("\n"), 1e3) },
        decide: (d) => ({ action: d === "deny" ? "decline" : "accept", content: d === "deny" ? void 0 : {} }),
        cancel
      };
    const questions = fields.map(([key, f]) => ({
      id: key,
      title: "",
      text: [f.title ?? key, f.description].filter(Boolean).join("\n"),
      options: choices(f).map((o) => ({ name: o.name.replace(PICK, ""), note: PICK.test(o.name) ? "推荐" : void 0 }))
    }));
    const why = /^The agent has (a|\d+) questions?\.?$/i.test(String(p.message ?? "")) ? void 0 : cut(String(p.message ?? ""), 600) || void 0;
    return {
      request: { id, kind: "question", why, questions },
      answer: (a) => ({
        action: "accept",
        content: Object.fromEntries(
          fields.flatMap(([key, f]) => {
            const v = a[key]?.trim();
            if (!v) return [];
            const hit = choices(f).find((o) => o.name === v || o.name.replace(PICK, "") === v);
            if (hit) return [[key, f.type === "array" ? [hit.value] : hit.value]];
            if (all.some(([k]) => k === key + OTHER)) return [[key + OTHER, v]];
            return [[key, /number|integer/.test(f.type) ? Number(v) : f.type === "array" ? [v] : v]];
          })
        )
      }),
      decide: () => ({ action: "decline" }),
      cancel
    };
  }
  return void 0;
}
function askText(r) {
  const what = cut(oneLine(r.what ?? ""), 300);
  if (r.kind === "command") return `想运行 ${what}`;
  if (r.kind === "file") return what ? `想修改 ${what}` : "想修改文件";
  if (r.kind === "access") return `想${what}`;
  if (r.kind === "question") return r.questions?.map((q) => q.text).filter(Boolean).join("\n") || r.why || "有问题需要你回答";
  return what ? what.startsWith("使用") ? "想" + what : what : "有一项请求需要你确认";
}
var SIGN_IN = "还没有登录 agy，任务无法执行。";
var signedOut = (e) => e?.code === -32e3 || /sign in|log ?in|unauthenticated|auth.*(required|expired)/i.test(String(e?.message ?? ""));
var WHY = [
  [/quota|usage limit|RESOURCE_EXHAUSTED|credits?\b/i, "当前账号的额度已经用完，恢复后可以继续会话。"],
  [/rate.?limit|too many requests|\b429\b/i, "请求过于频繁，请稍后继续会话。"],
  [/overloaded|UNAVAILABLE|high demand|\b50[234]\b/i, "服务繁忙，请稍后继续会话。"],
  [/model\b.*(not (found|supported|available)|no access|does not exist)/i, "当前账号用不了这个模型，请编辑任务换一个模型，再重新执行。"],
  [/context.*(length|window|too long)|too many tokens/i, "会话内容太长，超出了模型能处理的范围，请重新执行。"],
  [/(not|isn't) (supported|available) in your (country|region|location)/i, "当前网络所在的地区不能使用 agy，请检查网络设置。"],
  [/network|connection|ECONN|timed? ?out|dial tcp|no such host|proxy/i, "连接不上服务，请检查网络后继续会话。"]
];
function explain(e) {
  const raw = cut(String(e?.message ?? "").trim(), 400);
  const why = signedOut(e) ? "登录已经失效，请在终端运行 agy 重新登录。" : WHY.find(([re]) => re.test(raw))?.[1] ?? "";
  return [why, raw].filter(Boolean).join("\n") || "agy 没有说明失败原因。";
}
var STOPS = {
  max_tokens: "这一轮的输出太长，被 agy 截断了。可以让它继续。",
  max_turn_requests: "agy 连续工作的步数到了上限，先停了下来。可以让它继续。",
  refusal: "agy 拒绝继续这项任务。可以换一种说法，或者编辑任务后重新执行。"
};

// src/service/store.ts
var PRIORITIES = /* @__PURE__ */ new Set(["urgent", "high", "normal", "low"]);
var ACCESS_SET = /* @__PURE__ */ new Set(["ask", "edit", "auto", "full"]);
function normalizeTaskDefaults(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return void 0;
  const src = raw;
  const model = typeof src.model === "string" && src.model.trim() ? src.model.trim() : void 0;
  const effort = typeof src.effort === "string" && src.effort.trim() ? src.effort.trim() : void 0;
  const rawAccess = typeof src.access === "string" ? src.access : void 0;
  const access3 = rawAccess && ACCESS_SET.has(rawAccess) ? rawAccess : void 0;
  const rawPriority = typeof src.priority === "string" ? src.priority : void 0;
  const priority = rawPriority && PRIORITIES.has(rawPriority) ? rawPriority : void 0;
  if (!model && !effort && !access3 && !priority) return void 0;
  return {
    ...model ? { model } : {},
    ...effort ? { effort } : {},
    ...access3 ? { access: access3 } : {},
    ...priority ? { priority } : {}
  };
}
var VERSION = 1;
var CHUNK = 150 * 1024;
var LAZY = 2e3;
var size = (v) => Buffer.byteLength(JSON.stringify(v));
var Store = class {
  tasks = /* @__PURE__ */ new Map();
  settings = { autoArchiveDays: 7, archiveChatWithTask: true };
  /** 添加到看板的文件夹 */
  folders = [];
  /** 从看板移除的客户端项目 */
  hidden = [];
  /** 专门用来读取模型的会话 */
  probe;
  /** agy 设置里的默认模型和推理强度 */
  first = {};
  /** 连接过 Antigravity 客户端，之后任务都在客户端会话里执行。page 表示客户端支持看板页面 */
  client;
  readOnly = false;
  /** 最近一次写入失败的原因 */
  lastError = "";
  nextNo = 1;
  chunks = /* @__PURE__ */ new Map();
  queue = Promise.resolve();
  timers = /* @__PURE__ */ new Map();
  /** 写入失败、等待重试的任务 */
  dirty = /* @__PURE__ */ new Set();
  kv;
  log;
  constructor(kv2, log2 = () => {
  }) {
    this.kv = kv2;
    this.log = log2;
  }
  async load() {
    const meta = await this.kv.get("meta") ?? {};
    if ((meta.version ?? VERSION) > VERSION) this.readOnly = true;
    if (meta.settings) {
      const taskDefaults = normalizeTaskDefaults(meta.settings.taskDefaults);
      this.settings = {
        autoArchiveDays: typeof meta.settings.autoArchiveDays === "number" ? meta.settings.autoArchiveDays : this.settings.autoArchiveDays,
        archiveChatWithTask: typeof meta.settings.archiveChatWithTask === "boolean" ? meta.settings.archiveChatWithTask : true,
        ...taskDefaults ? { taskDefaults } : {}
      };
    }
    this.folders = meta.folders ?? [];
    this.hidden = meta.hidden ?? [];
    this.probe = meta.probe;
    this.first = meta.first ?? {};
    this.client = meta.client;
    const keys = await this.kv.keys();
    const stale = [];
    for (const key of keys.filter((k) => k.startsWith("arc:"))) {
      const list2 = await this.kv.get(key) ?? [];
      this.chunks.set(key, list2.map((t) => t.id));
      for (const t of list2) this.tasks.set(t.id, t);
    }
    for (const key of keys.filter((k) => k.startsWith("task:"))) {
      const t = await this.kv.get(key);
      if (!t?.id) continue;
      const old = this.tasks.get(t.id);
      if (old && old.updatedAt > t.updatedAt) {
        stale.push(async () => void await this.kv.delete(key));
        continue;
      }
      if (old) stale.push(() => this.dropFromChunk(t.id));
      this.tasks.set(t.id, t);
    }
    this.nextNo = Math.max(meta.nextNo ?? 1, 1 + Math.max(0, ...[...this.tasks.values()].map((t) => t.no)));
    if (!this.readOnly) for (const fn of stale) this.enqueue(fn);
  }
  takeNo() {
    const n = this.nextNo++;
    this.saveMeta();
    return n;
  }
  saveMeta() {
    this.enqueue(() => this.kv.set("meta", { version: VERSION, nextNo: this.nextNo, settings: this.settings, folders: this.folders, hidden: this.hidden, probe: this.probe, first: this.first, client: this.client }));
  }
  /** lazy 用于动态等高频变化，合并后写入 */
  put(t, lazy = false) {
    this.tasks.set(t.id, t);
    if (lazy) {
      if (!this.timers.has(t.id)) {
        const timer = setTimeout(() => {
          this.timers.delete(t.id);
          this.write(t.id);
        }, LAZY);
        timer.unref?.();
        this.timers.set(t.id, timer);
      }
      return;
    }
    this.cancel(t.id);
    this.write(t.id);
  }
  remove(id) {
    this.cancel(id);
    this.tasks.delete(id);
    this.enqueue(async () => {
      await this.dropFromChunk(id);
      await this.kv.delete("task:" + id);
    });
  }
  /** 等全部写入完成。仍在合并等待中的先写出 */
  async flush() {
    for (const id of [...this.timers.keys()]) {
      this.cancel(id);
      this.write(id);
    }
    await this.queue;
  }
  cancel(id) {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }
  /** 重试之前失败的写入 */
  retry() {
    if (this.lastError) for (const id of [...this.dirty]) this.write(id);
  }
  write(id) {
    this.dirty.add(id);
    this.enqueue(async () => {
      const t = this.tasks.get(id);
      if (!t) return void this.dirty.delete(id);
      if (t.archivedAt) {
        await this.putInChunk(t);
        await this.kv.delete("task:" + id);
      } else {
        await this.kv.set("task:" + id, t);
        await this.dropFromChunk(id);
      }
      this.dirty.delete(id);
    });
  }
  async putInChunk(t) {
    const own = [...this.chunks].find(([, ids]) => ids.includes(t.id))?.[0];
    if (own) {
      const list2 = this.listOf(own);
      return void await this.kv.set(own, list2);
    }
    const extra = size(t);
    for (const [key, ids] of this.chunks) {
      const list2 = this.listOf(key);
      if (size(list2) + extra > CHUNK) continue;
      await this.kv.set(key, [...list2, t]);
      ids.push(t.id);
      return;
    }
    let n = 1;
    while (this.chunks.has("arc:" + n)) n++;
    await this.kv.set("arc:" + n, [t]);
    this.chunks.set("arc:" + n, [t.id]);
  }
  listOf(key) {
    return (this.chunks.get(key) ?? []).map((id) => this.tasks.get(id)).filter((t) => !!t);
  }
  async dropFromChunk(id) {
    for (const [key, ids] of this.chunks) {
      if (!ids.includes(id)) continue;
      const left = ids.filter((x) => x !== id);
      if (left.length) {
        await this.kv.set(key, left.map((x) => this.tasks.get(x)).filter(Boolean));
        this.chunks.set(key, left);
      } else {
        await this.kv.delete(key);
        this.chunks.delete(key);
      }
      return;
    }
  }
  enqueue(fn) {
    if (this.readOnly) return;
    this.queue = this.queue.then(fn).then(
      () => void (this.lastError = ""),
      (e) => {
        this.lastError = String(e?.message ?? e);
        this.log("保存失败：" + this.lastError);
      }
    );
  }
};

// src/service/service.ts
var UserError = class extends Error {
  code;
  constructor(message, code2 = "action_failed") {
    super(message);
    this.code = code2;
  }
};
var UNDO_FOR = 3e4;
var AGY_FOR = 30 * 6e4;
var FILES_FOR = 8e3;
var SEEN_FOR = 6e4;
var QUIET = 25e3;
var PEEK_GAP = 8e3;
var ARCHIVE_RETRY = 5e3;
var ARCHIVE_RETRY_SLOW = 30 * 6e4;
var ARCHIVE_GIVE_UP = 7 * DAY;
var ARCHIVE_SYNC_WAIT = 1500;
var ACTIVE_SYNC_KEEP = 2 * 36e5;
var CLIENT_LOST = 6e4;
var CLIENT_START = 8e3;
var MODE = { ask: "default", edit: "accept-edits", auto: "auto", full: "default" };
var PRIORITY = ["urgent", "high", "normal", "low"];
var offered = (name) => /^gemini\b/i.test(String(name));
var INSTALL = process.platform === "win32" ? "irm https://antigravity.google/cli/install.ps1 | iex" : "curl -fsSL https://antigravity.google/cli/install.sh | bash";
var textOf = (e) => String(e?.message ?? e);
var within = (p, root) => norm(p) === norm(root) || norm(p).startsWith(norm(root) + path8.sep);
var option = (o, key) => o.configOptions?.find((c) => c.id === key);
var brief = (s2) => cut(s2.replace(/\s+/g, " ").trim(), 80);
var Service = class _Service {
  projects = [];
  workspaces = [];
  agy = { ready: true, models: [] };
  images;
  /** 视图、筛选和未提交的表单，关闭看板后再打开时还原 */
  ui = {};
  d;
  now;
  git;
  pace;
  talks;
  lives = /* @__PURE__ */ new Map();
  busy = /* @__PURE__ */ new Set();
  posting = /* @__PURE__ */ new Map();
  filing = /* @__PURE__ */ new Map();
  undos = /* @__PURE__ */ new Map();
  metaJson = "";
  refreshing;
  agyAt = 0;
  loading;
  /** 从终端同步会话时，上次读取的时间 */
  peeked = /* @__PURE__ */ new Map();
  looking = false;
  /** 会话归档依次执行，避免归档和撤销交错 */
  archiveJobs = Promise.resolve();
  /** 下次重试会话归档的时间，排队或执行中为无穷大 */
  archiveRetryAt = /* @__PURE__ */ new Map();
  /** 后台正在退出，不再开始新的会话归档 */
  closing = false;
  /** 最近在 agy 里用过的文件夹。读取要启动 agy，所以先记着 */
  seen;
  seenAt = 0;
  seeing;
  /** 客户端会话已经读到的内容，按任务编号存放 */
  tracks = /* @__PURE__ */ new Map();
  following = false;
  /** 最近一次确认客户端开着的时间 */
  clientAt = 0;
  /** 最近一次向客户端会话发出消息的时间 */
  toldAt = /* @__PURE__ */ new Map();
  constructor(d) {
    this.d = d;
    this.now = d.now ?? Date.now;
    this.git = d.git ?? git_exports;
    this.pace = d.pace ?? 1;
    this.talks = d.talks ?? talks;
    this.images = new Images(path8.join(d.dir, "images"));
  }
  get store() {
    return this.d.store;
  }
  log(m) {
    this.d.log?.(m);
  }
  get treeRoot() {
    return path8.join(this.d.dir, "worktrees");
  }
  /** 正在执行或正在处理的数量，不为零时后台不能退出 */
  get running() {
    return this.lives.size + this.busy.size;
  }
  /** 是否存在尚未完成的会话归档待办 */
  get hasPendingSync() {
    if (this.store.readOnly) return false;
    for (const t of this.store.tasks.values()) if (t.run?.archiving) return true;
    return false;
  }
  /** 是否存在近期产生的会话归档待办，用于在客户端关闭期间保持后台守候 */
  hasActiveSync(maxAgeMs = ACTIVE_SYNC_KEEP) {
    if (this.store.readOnly) return false;
    const now = this.now();
    for (const t of this.store.tasks.values()) {
      if (t.run?.archiving && now - t.run.archiving.since < maxAgeMs) return true;
    }
    return false;
  }
  /** 记下客户端的连接信息。第一次连接后，任务固定在客户端会话里执行 */
  hello(v) {
    const { client: client2 } = this.d;
    if (!client2) return;
    client2.hello(v);
    if (!client2.on) return;
    this.clientAt = this.now();
    const page = client2.page || !!this.store.client?.page;
    if (!this.store.client || this.store.client.page !== page) {
      this.store.client = { page };
      this.store.saveMeta();
      this.log("任务改为在 Antigravity 客户端会话里执行" + (page ? "，可以从看板跳转到会话" : ""));
    }
    this.postMeta();
  }
  /** 可用的客户端。从没有连接过时返回空，按命令行的方式执行；连接过但现在没有打开时说明原因 */
  clientOr() {
    if (this.d.client?.on) return this.d.client;
    if (this.d.client && this.store.client) throw new UserError(new ClientGone().message, "conflict");
    return void 0;
  }
  /** 客户端左侧栏里的会话名称，带上任务编号方便查找 */
  talkTitle(t) {
    return `${code(t)} ${t.title}`;
  }
  /** resume 表示接管意外退出的后台，接着执行被打断的任务 */
  async init(resume = false) {
    await this.store.load();
    this.sweep();
    for (const t of this.store.tasks.values())
      if (!t.archivedAt && t.run && !t.run.outside && (t.status === "running" || t.run.request)) void this.recover(t, resume);
  }
  async dispose() {
    for (const x of [...this.posting.values(), ...this.filing.values()]) clearTimeout(x);
    this.closing = true;
    await this.talks.close?.().catch(() => {
    });
    await Promise.all([...[...this.lives.values()].map((l) => l.link.close())]);
    await this.store.flush();
  }
  /* ---------- 项目、目录与模型 ---------- */
  /** force 时重新读取模型和登录状态 */
  refresh(force = false) {
    if (force) this.agyAt = 0;
    this.refreshing ??= this.load(force).finally(() => this.refreshing = void 0);
    return this.refreshing;
  }
  async load(force) {
    if (this.now() - this.agyAt > (this.agy.ready && this.agy.models.length ? AGY_FOR : 15e3)) {
      this.agyAt = this.now();
      this.loading ??= this.loadAgy().finally(() => {
        this.loading = void 0;
        this.postMeta();
      });
    }
    await this.loadProjects().catch((e) => this.log("读取项目失败：" + textOf(e)));
    if (force) await this.loading;
    this.postMeta();
  }
  postMeta() {
    const json = JSON.stringify(this.meta());
    if (json === this.metaJson) return;
    this.metaJson = json;
    this.d.post("meta", this.meta());
  }
  async loadProjects() {
    const { folders, hidden } = this.store;
    const outer = (await (this.d.outer ?? clientProjects)().catch(() => [])).map((p) => ({ ...p, outer: true }));
    const all = [...folders.map((f) => ({ name: path8.basename(f) || f, roots: [f], outer: false })), ...outer];
    const taken = /* @__PURE__ */ new Set();
    const list2 = all.filter(({ roots, outer: outer2 }) => {
      const key = norm(roots[0]);
      if (taken.has(key) || outer2 && hidden.some((h) => norm(h) === key)) return false;
      taken.add(key);
      return true;
    });
    const found = await Promise.all(
      list2.map(async (p) => {
        const list3 = [];
        const id = p.roots[0];
        let git2 = false;
        const add = (dir2, branch) => {
          if (!list3.some((w) => norm(w.path) === norm(dir2))) list3.push({ id: dir2, projectId: id, name: path8.basename(dir2) || dir2, branch, path: dir2 });
        };
        for (const root of p.roots) {
          if (!await isDir(root)) continue;
          const trees2 = await this.git.trees(root);
          if (!trees2) {
            add(root, "");
            continue;
          }
          git2 = true;
          const here = trees2.find((x) => norm(x.path) === norm(root));
          if (here) {
            add(root, here.branch);
            for (const x of trees2) if (!within(x.path, this.treeRoot)) add(x.path, x.branch);
          } else {
            const top2 = await this.git.top(root);
            add(root, top2 && trees2.find((x) => norm(x.path) === norm(top2))?.branch || "");
          }
        }
        return list3.length ? { project: { id, name: p.name, git: git2, dir: path8.basename(list3[0].path), path: list3[0].path }, list: list3 } : null;
      })
    );
    this.projects = found.flatMap((f) => f ? [f.project] : []);
    this.workspaces = found.flatMap((f) => f?.list ?? []);
  }
  /**
   * 模型、默认设置和登录状态只能从会话里读到。每次都新建会话会在 agy 里留下一串空记录，
   * 所以只建一个，以后一直用它
   */
  async loadAgy() {
    const cwd = this.d.dir;
    let link;
    try {
      link = await this.d.connect(cwd);
      const old = this.store.probe;
      let s2 = old && await link.call("session/resume", { sessionId: old, cwd, mcpServers: [] }).catch((e) => {
        if (signedOut(e)) throw e;
      });
      if (!s2) {
        s2 = await link.call("session/new", { cwd, mcpServers: [] });
        this.store.probe = s2.sessionId;
        this.store.saveMeta();
      }
      const id = s2.sessionId ?? old;
      const pick = option;
      const model = pick(s2, "model");
      const models = [];
      for (const o of model?.options ?? []) {
        if (!offered(o.name)) continue;
        const r = await link.call("session/set_config_option", { sessionId: id, configId: "model", value: o.value }).catch(() => ({}));
        const level = pick(r, "thought_level");
        models.push({ id: o.value, name: o.name, note: o.description || void 0, efforts: level?.options.map((x) => x.value) ?? [], effort: level?.currentValue ?? "" });
      }
      const auto = !!s2.modes?.availableModes?.some((m) => m.id === "auto");
      if (old !== id) this.store.first = { model: model?.currentValue, effort: pick(s2, "thought_level")?.currentValue };
      this.agy = { ready: true, models, auto, ...this.store.first };
      this.store.saveMeta();
      await this.readSeen(link).catch(() => {
      });
    } catch (e) {
      const gone = textOf(e) === MISSING;
      const out = signedOut(e);
      this.log("读取 agy 信息失败：" + textOf(e));
      this.agy = {
        ...this.agy,
        ready: !gone && !out,
        problem: gone ? MISSING : out ? SIGN_IN : "暂时连接不上 agy：" + cut(textOf(e), 160),
        fix: gone ? INSTALL : out ? "agy" : void 0
      };
    } finally {
      void link?.close();
    }
  }
  /** 新建的会话使用用户在 agy 里设置的默认模型，顺便记下来 */
  defaults(s2) {
    const first2 = { model: option(s2, "model")?.currentValue, effort: option(s2, "thought_level")?.currentValue };
    if (!first2.model || JSON.stringify(first2) === JSON.stringify(this.store.first)) return;
    this.store.first = first2;
    this.agy = { ...this.agy, ...first2 };
    this.store.saveMeta();
    this.postMeta();
  }
  /** 把文件夹加到看板。已经有了就直接使用 */
  async addProject(dir2) {
    this.writable();
    const full = path8.resolve(String(dir2 ?? ""));
    if (!dir2 || !path8.isAbsolute(String(dir2)) || !await isDir(full)) throw new UserError("没有这个文件夹", "invalid_params");
    const key = norm(full);
    const known = () => this.workspaces.find((w) => norm(w.path) === key)?.projectId;
    this.store.hidden = this.store.hidden.filter((h) => norm(h) !== key);
    await this.loadProjects();
    if (!known()) {
      this.store.folders = [...this.store.folders, full];
      await this.loadProjects();
    }
    this.store.saveMeta();
    this.postMeta();
    return { ...this.meta(), id: known() ?? full };
  }
  async dropProject(id) {
    this.writable();
    const p = this.projects.find((x) => x.id === id);
    if (!p) throw new UserError("项目已经不在看板里", "invalid_params");
    if ([...this.store.tasks.values()].some((t) => t.projectId === p.id && (t.status === "running" || t.run?.request))) throw new UserError("这个项目还有没结束的任务，暂时不能移除", "conflict");
    const key = norm(p.id);
    this.store.folders = this.store.folders.filter((f) => norm(f) !== key);
    const outer = await (this.d.outer ?? clientProjects)().catch(() => []);
    if (outer.some((o) => norm(o.roots[0]) === key)) this.store.hidden = [...this.store.hidden, p.id];
    this.store.saveMeta();
    await this.loadProjects();
    this.postMeta();
    return this.meta();
  }
  added = (p) => this.workspaces.some((w) => norm(w.path) === norm(p));
  folders(dir2) {
    return browse(dir2, this.added);
  }
  /** 最近在 agy 里工作过的文件夹 */
  async recent() {
    if (!this.seen) await this.loading;
    if (!this.seen || this.now() - this.seenAt > SEEN_FOR) {
      this.seeing ??= this.lookSeen().finally(() => this.seeing = void 0);
      if (!this.seen) await this.seeing;
    }
    const list2 = await Promise.all((this.seen ?? []).map(async ({ path: p, at }) => await isDir(p) ? { name: path8.basename(p) || p, path: p, git: await isRepo(p), at, added: this.added(p) || void 0 } : null));
    return list2.filter((x) => !!x).slice(0, 20);
  }
  async lookSeen() {
    let link;
    try {
      link = await this.d.connect(this.d.dir);
      await this.readSeen(link);
    } catch (e) {
      this.log("读取最近的文件夹失败：" + textOf(e));
    } finally {
      void link?.close();
    }
  }
  async readSeen(link) {
    const { sessions } = await link.call("session/list", {}, 15e3);
    const seen = /* @__PURE__ */ new Map();
    for (const s2 of sessions) {
      const dir2 = s2.cwd && (String(s2.cwd).startsWith("file:") ? toPath(s2.cwd) : path8.resolve(String(s2.cwd).replace(/^\/(?=[a-z]:)/i, "")));
      if (!dir2 || within(dir2, this.d.dir) || within(os5.homedir(), dir2)) continue;
      const key = [...seen.keys()].find((k) => norm(k) === norm(dir2)) ?? dir2;
      seen.set(key, Math.max(seen.get(key) ?? 0, Date.parse(s2.updatedAt) || 0));
    }
    this.seen = [...seen].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([path14, at]) => ({ path: path14, at }));
    this.seenAt = this.now();
  }
  meta() {
    const client2 = this.d.client?.on ? "on" : this.store.client ? "off" : void 0;
    return { projects: this.projects, workspaces: this.workspaces, agy: this.agy, settings: this.store.settings, ...client2 ? { client: client2 } : {} };
  }
  async snapshot(where2 = "page") {
    const wait = this.refresh();
    await (this.metaJson ? Promise.race([wait, new Promise((r) => setTimeout(r, 400 * this.pace))]) : wait);
    const tasks = [...this.store.tasks.values()];
    const last = tasks.reduce((a, b) => a && a.no > b.no ? a : b, void 0);
    return {
      ...this.meta(),
      tasks: tasks.map((t) => this.view(t)),
      promptRequests: this.promptRequests(),
      prefer: last ? { workspaceId: last.workspaceId, model: last.model, effort: last.effort, access: last.access, worktree: last.worktree } : {},
      ui: this.ui[where2] ?? null,
      readOnly: this.store.readOnly
    };
  }
  /** 生成供前端展示的任务摘要视图，包含尚未完成的会话同步状态 */
  view(t) {
    const { run: r, ...rest } = t;
    if (!r) return rest;
    const { startedAt, endedAt, now, calls, ask, request, thread, worktree, outside, client: client2, archiving } = r;
    return {
      ...rest,
      branch: r.branch,
      path: r.path,
      run: { startedAt, endedAt, now, calls, ask, request, thread, worktree, outside, client: client2, ...archiving ? { archiving } : {} }
    };
  }
  detail(id) {
    const r = this.need(id).run;
    return { id, feed: (r?.feed ?? []).map(({ names: _, ...f }) => f), files: r?.files ?? [], messages: r?.messages ?? [], result: r?.result };
  }
  need(id) {
    const t = this.store.tasks.get(id);
    if (!t) throw new UserError("任务已经不存在", "invalid_params");
    return t;
  }
  writable() {
    if (this.store.readOnly) throw new UserError("任务数据由更新版本的插件创建，请先升级插件", "conflict");
  }
  /* ---------- 保存与推送 ---------- */
  /** lazy 用于动态等高频变化：合并写入，也不改变更新时间 */
  touch(t, lazy = false) {
    if (this.store.tasks.get(t.id) !== t) return t;
    if (!lazy) t.updatedAt = this.now();
    this.store.put(t, lazy);
    if (!this.posting.has(t.id))
      this.posting.set(
        t.id,
        setTimeout(() => {
          this.posting.delete(t.id);
          const cur = this.store.tasks.get(t.id);
          if (cur) this.d.post("task", this.view(cur));
        }, 200 * this.pace)
      );
    return t;
  }
  /** 整理界面传来的内容，只保留有效的图片编号 */
  pics(list2, max) {
    const ids = Array.isArray(list2) ? [...new Set(list2.filter(Images.valid))].slice(0, max) : [];
    return ids.length ? ids : void 0;
  }
  checks(list2) {
    return (list2 ?? []).map((a) => ({ text: String(a?.text ?? "").trim().slice(0, 300), done: !!a?.done, images: this.pics(a?.images, 4) })).filter((a) => a.text || a.images).slice(0, 30).map((a) => ({ ...a, text: a.text || "与图片一致" }));
  }
  /** 从会话编号或 conversation:// 链接中提取纯 agy 会话编号 */
  static normalizeSessionId(raw) {
    const text = raw.trim();
    if (!text) return "";
    return text.replace(/^conversation:\/\//i, "").trim();
  }
  /** 将新建任务直接绑定到已有 agy 会话，仅只读探查与追踪而不发送新消息 */
  async attachExistingSession(t, w, sessionId, stamp) {
    const now = this.now();
    const busy = await this.talks.busy(sessionId).catch(() => false);
    const going = busy || stamp.open && now - stamp.at < QUIET * this.pace;
    const run3 = {
      branch: w.branch,
      path: w.path,
      thread: sessionId,
      outside: going ? true : void 0,
      stamp: stamp.at,
      startedAt: now,
      reported: true,
      now: going ? "已有会话正在处理" : "已关联已有会话",
      calls: [],
      feed: [],
      files: [],
      messages: []
    };
    run3.base = await this.git.head(w.path);
    pushFeed(run3, { at: now, kind: "start", text: "关联已有 agy 会话", detail: run3.branch || run3.path });
    Object.assign(t, { status: "running", reason: void 0, doneAt: void 0, run: run3 });
    if (going) {
      this.touch(t);
    } else {
      const talk = await this.read(run3).catch(() => void 0);
      if (talk) {
        run3.said = talk.users.map(brief);
        run3.messages = talk.messages;
        this.settle(t, { last: talk.last });
      } else {
        this.pend(t, "review", "已关联已有会话，请检查当前结果。", { kind: "done", text: "已关联已有会话" });
      }
    }
    void this.collect(t);
    this.log(`已将任务 ${code(t)} 绑定到已有 agy 会话：${sessionId}（状态：${t.status}${t.reason ? `/${t.reason}` : ""}）`);
    return this.view(t);
  }
  /** 绑定客户端里的会话，只读取进度，不发送消息 */
  async attachClient(t, w, sessionId, client2) {
    const now = this.now();
    const run3 = { branch: w.branch, path: w.path, thread: sessionId, client: true, outside: true, startedAt: now, reported: true, now: "正在读取会话", calls: [], feed: [], files: [], messages: [] };
    run3.base = await this.git.head(w.path);
    pushFeed(run3, { at: now, kind: "start", text: "关联客户端会话", detail: run3.branch || run3.path });
    Object.assign(t, { status: "running", reason: void 0, doneAt: void 0, run: run3 });
    this.touch(t);
    const state = (await client2.list()).get(sessionId);
    if (state) await this.track(t, run3, state, client2).catch((e) => this.log("读取客户端会话失败：" + textOf(e)));
    this.log(`已将任务 ${code(t)} 绑定到客户端会话：${sessionId}`);
    return this.view(t);
  }
  /** 创建或更新任务；创建时传入 sessionId 可直接绑定已有 agy 会话而不启动新会话 */
  async save(v) {
    this.writable();
    const title = String(v.title ?? "").trim().slice(0, 120);
    if (!title) throw new UserError("请填写任务名称", "invalid_params");
    const old = v.id ? this.need(v.id) : void 0;
    const common = {
      title,
      desc: String(v.desc ?? "").trim().slice(0, 2e4),
      images: this.pics(v.images, 9),
      accept: this.checks(v.accept),
      priority: PRIORITY.includes(v.priority) ? v.priority : "normal",
      model: v.model || void 0,
      effort: v.effort || void 0,
      access: Object.hasOwn(MODE, v.access) ? v.access : "full",
      start: v.start || void 0,
      due: v.due || void 0
    };
    if (old && old.status !== "todo") {
      const renamed = old.title !== title;
      this.touch(Object.assign(old, common));
      if (renamed && old.run?.client && old.run.thread) void this.d.client?.rename(old.run.thread, this.talkTitle(old)).catch((e) => this.log("修改会话名称失败：" + textOf(e)));
      return { task: this.view(old) };
    }
    const at = () => this.workspaces.find((x) => x.id === v.workspaceId);
    if (!at()) await this.refresh();
    const w = at();
    if (!w && old?.workspaceId !== v.workspaceId) throw new UserError("请选择一个可用的项目", "invalid_params");
    const place = w ? { projectId: w.projectId, projectName: this.projects.find((p) => p.id === w.projectId)?.name ?? w.name, workspaceId: w.id, branch: w.branch, path: w.path } : {};
    const extra = { ...common, ...place, worktree: !!v.worktree };
    if (old) return { task: this.view(this.touch(Object.assign(old, extra))) };
    const rawSessionId = typeof v.sessionId === "string" ? v.sessionId.trim() : "";
    let attached;
    if (rawSessionId) {
      const sessionId = _Service.normalizeSessionId(rawSessionId);
      if (!sessionId) throw new UserError("请提供有效的 agy 会话编号", "invalid_params");
      const conflict = [...this.store.tasks.values()].find(
        (x) => !x.archivedAt && (x.status === "running" || x.status === "pending") && x.run?.thread === sessionId
      );
      if (conflict) throw new UserError(`该会话已关联到任务 ${code(conflict)}`, "conflict");
      const inClient = this.d.client?.on && (await this.d.client.list().catch(() => /* @__PURE__ */ new Map())).has(sessionId);
      const stamp = inClient ? void 0 : await this.talks.stamp(sessionId);
      if (!stamp && !inClient) throw new UserError("未找到指定的 agy 会话，请确认会话编号是否正确", "invalid_params");
      attached = { sessionId, stamp };
    }
    const now = this.now();
    const no = this.store.takeNo();
    const t = { id: `t${no}-${now.toString(36)}`, no, status: "todo", createdAt: now, updatedAt: now, ...extra };
    this.store.tasks.set(t.id, t);
    if (attached) {
      if (!attached.stamp) return { task: await this.attachClient(t, w, attached.sessionId, this.d.client) };
      return { task: await this.attachExistingSession(t, w, attached.sessionId, attached.stamp) };
    }
    this.touch(t);
    if (!v.run) return { task: this.view(t) };
    try {
      return { task: await this.run(t.id, t.worktree ? "new" : "here") };
    } catch (e) {
      return { task: this.view(t), error: textOf(e) };
    }
  }
  patch(id, p) {
    this.writable();
    const t = this.need(id);
    const at = t.updatedAt;
    if (p.priority && PRIORITY.includes(p.priority)) t.priority = p.priority;
    if (p.accept) t.accept = this.checks(p.accept);
    this.touch(t);
    t.updatedAt = at;
    return this.view(t);
  }
  /* ---------- 执行 ---------- */
  async exclusive(id, fn) {
    this.writable();
    if (this.busy.has(id)) throw new UserError("上一步操作还没有完成，请稍候", "conflict");
    this.busy.add(id);
    try {
      return await fn();
    } finally {
      this.busy.delete(id);
    }
  }
  /** 交给 agy 的任务说明。图片在正文里按顺序编号，随消息一起发送，客户端会话改为在末尾列出文件位置 */
  brief(t, inClient = false) {
    const pics = [];
    const label = (ids) => ids.map((id) => `图片 ${pics.push(id)}`).join("、");
    const parts = [t.title];
    if (t.desc) parts.push(t.desc);
    if (t.images?.length) parts.push(`任务图片：${label(t.images)}`);
    if (t.accept.length) parts.push("验收标准：\n" + t.accept.map((a, i) => `${i + 1}. ${a.text}${a.images?.length ? `（见${label(a.images)}）` : ""}`).join("\n"));
    if (pics.length) parts.push(inClient ? `${pics.length} 张图片的文件位置列在最后，编号和上面一致。它们是需求的一部分。` : `随消息附上了 ${pics.length} 张图片，按上面的编号排列。它们是需求的一部分。`);
    parts.push("完成后请用几句话说明改了什么、怎么验证的。如果需要我做决定，请直接提问并等待我的回复。");
    parts.push(`只有全部要求都做完并验证过，才在回复的最后单独写一行「${DONE_MARK}」。只完成了其中一步，或者还要等我确认才能继续时，不要写这一行。`);
    return { text: parts.join("\n\n"), pics };
  }
  /** 客户端会话的消息只能是文字，图片改为写明本机位置，由 agy 自己查看 */
  withFiles(text, pics) {
    if (!pics.length) return text;
    return `${text}

图片文件在本机，请先逐张查看：
${pics.map((id, i) => `图片 ${i + 1}：${this.images.file(id)}`).join("\n")}`;
  }
  /** 客户端的模型编号包含推理强度，没有指定强度时用这个模型的默认强度查找 */
  async modelsIn(client2, id, effort) {
    if (!id) return [];
    const m = this.agy.models.find((x) => x.id === id);
    return client2.pick({ id, name: m?.name, effort: effort || m?.effort || void 0 });
  }
  /** 在客户端里新建会话并开始执行，返回会话编号。会话显示在左侧栏对应的项目下面 */
  async startInClient(client2, v) {
    const models = v.model ? await this.modelsIn(client2, v.model, v.effort) : [...await this.modelsIn(client2, this.agy.model, v.effort ?? this.agy.effort), ""];
    if (v.model && !models.length) throw new UserError("客户端里没有这个模型，请编辑任务换一个模型");
    const project = await client2.project(v.path);
    const id = await client2.create({ title: v.title, project, models, text: v.text });
    this.log(`已在客户端新建会话：${id}（${v.title}）`);
    return id;
  }
  async input(text, pics = []) {
    const images = await Promise.all(pics.map((id) => this.images.load(id)));
    return [{ type: "text", text }, ...images.filter((x) => !!x).map((x) => ({ type: "image", ...x }))];
  }
  /** 模型、推理强度和权限 */
  async setup(t, link, s2) {
    const sessionId = t.run?.thread ?? s2.sessionId;
    const set = (configId, value) => link.call("session/set_config_option", { sessionId: s2.sessionId ?? sessionId, configId, value });
    if (t.model && t.model !== option(s2, "model")?.currentValue)
      await set("model", t.model).catch(() => {
        throw new UserError("当前账号用不了这个模型，请编辑任务换一个模型");
      });
    if (t.effort) await set("thought_level", t.effort).catch((e) => this.log("设置推理强度失败：" + textOf(e)));
    if (MODE[t.access] !== s2.modes?.currentModeId)
      await link.call("session/set_mode", { sessionId: s2.sessionId ?? sessionId, modeId: MODE[t.access] }).catch((e) => {
        throw new UserError(t.access === "auto" ? "当前账号或系统还不能用「自动执行」，请编辑任务换一种权限" : "设置执行权限失败：" + textOf(e));
      });
  }
  /** 仅向界面展示独立建单会话的待答复请求，不写入任务库 */
  promptRequests() {
    return [...this.lives.values()].flatMap((live) => live.prompt && live.asked ? [this.view(live.prompt)] : []);
  }
  /** 新建项目会话，使用看板选定的模型与执行权限 */
  async newSession(t, link, cwd) {
    const session = await link.call("session/new", { cwd, mcpServers: [] }, 12e4);
    if (!session?.sessionId) throw new UserError("创建会话失败，未收到会话编号");
    this.defaults(session);
    await this.setup(t, link, session);
    return session.sessionId;
  }
  /** 在已登记的工作区启动独立会话。连接过客户端时在客户端里新建并跳转，direct 表示由当前页面自己跳转；否则复用任务执行的连接生命周期和人工授权通道 */
  async startPrompt(v, defaults, direct = false) {
    this.writable();
    if (!Array.isArray(v.images) || !v.images.every(Images.valid)) throw new UserError("图片编号无效，请重新添加图片");
    if (typeof v.request !== "string" || !v.request.trim() && !v.images.length) throw new UserError("请填写需求或添加图片");
    if (v.status !== "执行中" && v.status !== "待执行") throw new UserError("请选择建单状态");
    const w = this.workspaces.find((item) => item.id === v.workspaceId && item.projectId === v.projectId);
    if (!w) throw new UserError("项目或工作区已不可用，请重新选择项目");
    const client2 = this.clientOr();
    const agent = this.agy;
    if (!client2 && !agent.ready && agent.problem) throw new UserError(agent.problem);
    for (const image of v.images) {
      const file2 = await stat6(this.images.file(image)).catch(() => null);
      if (!file2?.isFile() || !file2.size) throw new UserError("图片已失效，请重新添加");
    }
    const cwd = w.path;
    const now = this.now();
    const projectName = this.projects.find((p) => p.id === w.projectId)?.name ?? w.name;
    const text = buildPromptText({ projectName, projectPath: cwd, status: v.status, request: v.request, imageCount: v.images.length });
    if (client2) {
      this.log(`正在客户端启动建单会话：${projectName}，${v.status}，图片 ${v.images.length} 张`);
      const thread = await this.startInClient(client2, { title: `提示词建单 ${cut(v.request.replace(/\s+/g, " ").trim(), 30)}`.trim(), path: cwd, text: this.withFiles(text, v.images), ...defaults }).catch((e) => {
        throw e instanceof UserError ? e : new UserError("启动建单会话失败：" + textOf(e));
      });
      return { thread, ...this.jump(thread, direct) };
    }
    const t = {
      id: "prompt:" + randomUUID2(),
      no: 0,
      title: "提示词建单",
      desc: "",
      accept: [],
      projectId: w.projectId,
      projectName,
      workspaceId: w.id,
      branch: w.branch,
      path: cwd,
      ...defaults,
      priority: "normal",
      worktree: false,
      status: "todo",
      createdAt: now,
      updatedAt: now
    };
    const run3 = { path: cwd, branch: w.branch, startedAt: now, now: "正在启动 agy", calls: [], feed: [], files: [], messages: [] };
    this.log(`正在启动建单会话：${projectName}，${v.status}，图片 ${v.images.length} 张`);
    return this.exclusive(t.id, async () => {
      let link;
      try {
        link = await this.d.connect(cwd, t.access === "full");
        run3.thread = await this.newSession(t, link, cwd);
        await this.begin(t, run3, link, text, v.images, true);
      } catch (error) {
        await link?.close();
        this.log(`建单会话启动失败：${error?.name}`);
        if (error instanceof UserError) throw error;
        throw new UserError("agy 建单会话启动失败，请先检查项目会话，避免重复建单");
      }
      this.log(`已启动建单会话：${run3.thread}`);
      return { thread: run3.thread };
    });
  }
  run(id, mode) {
    return this.exclusive(id, async () => {
      const t = this.need(id);
      if (t.status === "running") throw new UserError("任务正在执行", "conflict");
      if (t.run?.request) throw new UserError("agy 正在等你答复，请先处理或停止", "conflict");
      const at = () => this.workspaces.find((x) => x.id === t.workspaceId);
      if (!at()) await this.refresh();
      const w = at();
      if (!w) throw new UserError(t.status === "todo" ? "项目目录已经不存在，请编辑任务重新选择" : "项目目录已经不存在，可以移回「未开始」后重新选择");
      const client2 = this.clientOr();
      if (client2) return this.runInClient(t, w, mode, client2);
      if (!this.agy.ready && this.agy.problem) throw new UserError(this.agy.problem);
      let tree;
      if (mode === "new") {
        if (!this.projects.find((p) => p.id === w.projectId)?.git) throw new UserError("这个项目不是 Git 仓库，不能新建工作树");
        const name = code(t).toLowerCase();
        tree = await this.git.addTree(w.path, path8.join(this.treeRoot, path8.basename(w.path) || "project", name), "agy/" + name).catch((e) => {
          throw new UserError("新建工作树失败：" + textOf(e));
        });
      }
      const cwd = tree?.path ?? w.path;
      const run3 = { branch: tree?.branch ?? w.branch, path: cwd, worktree: tree?.path, startedAt: this.now(), now: "正在启动 agy", calls: [], feed: [], files: [], messages: [] };
      let link;
      try {
        run3.base = await this.git.head(cwd);
        if (!tree) run3.baseline = this.git.baselineOf(await this.git.changes(cwd, run3.base) ?? []);
        link = await this.d.connect(cwd, t.access === "full");
        run3.thread = await this.newSession(t, link, cwd);
        pushFeed(run3, { at: run3.startedAt, kind: "start", text: "启动 agy", detail: run3.branch || run3.path });
        const { text, pics } = this.brief(t);
        await this.begin(t, run3, link, text, pics);
      } catch (e) {
        await link?.close();
        if (tree) await this.git.removeTree(tree.path).catch(() => {
        });
        if (e instanceof UserError) throw e;
        throw new UserError("agy 启动失败：" + explain(e));
      }
      return this.view(this.touch(t));
    });
  }
  /** 在客户端会话里执行任务，之后由 follow 读取进度。没有建成会话时任务保持原状 */
  async runInClient(t, w, mode, client2) {
    if (mode === "new") throw new UserError("在客户端会话里执行时还不能新建工作树，请选择「项目目录」");
    const run3 = { branch: w.branch, path: w.path, client: true, outside: true, startedAt: this.now(), now: "正在思考", calls: [], feed: [], files: [], messages: [] };
    run3.base = await this.git.head(w.path);
    run3.baseline = this.git.baselineOf(await this.git.changes(w.path, run3.base) ?? []);
    const { text, pics } = this.brief(t, true);
    try {
      run3.thread = await this.startInClient(client2, { title: this.talkTitle(t), path: w.path, text: this.withFiles(text, pics), model: t.model, effort: t.effort });
    } catch (e) {
      this.log(`任务 ${code(t)} 在客户端启动失败：${textOf(e)}`);
      if (e instanceof UserError) throw e;
      throw new UserError("客户端启动会话失败：" + textOf(e));
    }
    pushFeed(run3, { at: run3.startedAt, kind: "start", text: "在客户端新建会话", detail: run3.branch || run3.path });
    this.tracks.delete(t.id);
    this.toldAt.set(t.id, this.now());
    Object.assign(t, { status: "running", reason: void 0, doneAt: void 0, run: run3 });
    return this.view(this.touch(t));
  }
  /** 启动任务或独立建单会话的一轮，保留授权通道，发送失败时恢复原状态 */
  async begin(t, run3, link, text, pics = [], isPrompt = false) {
    const input = await this.input(text, pics);
    if (isPrompt && input.length !== pics.length + 1) throw new UserError("图片读取失败，请重新添加");
    const live = { prompt: isPrompt ? t : void 0, link, run: run3, talk: new Talk(run3.messages ??= []), turn: 0, steps: /* @__PURE__ */ new Set(), queue: [], extra: [], denied: false, shown: 0, over: false };
    const before = { status: t.status, reason: t.reason, doneAt: t.doneAt, run: t.run };
    const { endedAt, ask, outside } = run3;
    Object.assign(run3, { endedAt: void 0, ask: void 0, request: void 0, outside: void 0 });
    Object.assign(t, { status: "running", reason: void 0, doneAt: void 0, run: run3 });
    this.lives.set(t.id, live);
    link.listen((n) => this.hear(t, live, n));
    let failed;
    const first2 = this.prompt(t, live, input, (e) => failed = e);
    link.lost((why) => {
      if (live.over) return;
      this.end(t, live);
      if (live.prompt) this.d.post("notice", "建单会话连接中断，请检查会话 " + live.run.thread);
      this.pend(t, "lost", `${why}
会话仍然保留，可以继续。`, { kind: "fail", text: "agy 意外退出" });
    });
    await Promise.race([first2, this.wait(1200)]);
    if (failed) {
      this.end(t, live);
      Object.assign(run3, { endedAt, ask, outside });
      Object.assign(t, before);
      throw failed;
    }
    ;
    (run3.said ??= []).push(brief(text));
    if (run3.now.startsWith("正在")) run3.now = "正在思考";
  }
  wait = (ms) => new Promise((r) => setTimeout(r, ms * this.pace));
  /** 发送一条消息。agy 在这一轮真正结束时才返回 */
  async prompt(t, live, prompt, early) {
    const turn = ++live.turn;
    const at = this.now();
    try {
      const r = await live.link.call("session/prompt", { sessionId: live.run.thread, prompt }, 0);
      if (live.over || turn !== live.turn) return;
      this.end(t, live, true);
      this.settle(t, { stop: r?.stopReason, last: live.talk.text }, live.denied);
    } catch (e) {
      if (live.over || turn !== live.turn) return;
      if (early && this.now() - at < 1e3 * this.pace && !live.talk.text) return early(e);
      this.end(t, live);
      if (live.prompt) this.d.post("notice", "建单会话执行失败，请在 agy 中查看会话 " + live.run.thread);
      this.settle(t, { error: e, last: live.talk.text });
    }
  }
  /** 先关闭 ACP 进程释放锁，建单首轮正常结束后再用终端继续同一会话 */
  end(t, live, completed = false) {
    const r = live.run;
    live.over = true;
    r.request = void 0;
    if (live.extra.length) {
      r.unsent = live.extra;
      r.said = r.said?.filter((x) => !live.extra.some((e) => brief(e) === x));
    }
    if (this.lives.get(t.id) === live) this.lives.delete(t.id);
    if (live.prompt) this.d.post("promptRequests", this.promptRequests());
    if (live.prompt) {
      void live.link.close().then(async () => {
        if (completed && r.thread) await this.talks.show(r.thread, r.path);
      }).catch(() => {
        this.log(`建单会话打开失败：${r.thread}`);
        this.d.post("notice", `建单会话已创建，但未能打开终端，请在 agy 中查看会话 ${r.thread}`);
      });
      return;
    }
    void live.link.close().then(() => this.stamp(t, r));
  }
  async stamp(t, r) {
    const s2 = r.thread && await this.talks.stamp(r.thread).catch(() => void 0);
    if (!s2 || t.run !== r || this.lives.has(t.id)) return;
    r.stamp = s2.at;
    this.touch(t, true);
  }
  hear(t, live, n) {
    if (live.over) return;
    const r = live.run;
    if (n.id !== void 0) return this.asked(t, live, n);
    if (n.method !== "session/update") return;
    const u = n.params?.update ?? {};
    const text = u.content?.type === "text" ? String(u.content.text ?? "") : "";
    if (u.sessionUpdate === "agent_message_chunk") {
      live.denied = false;
      live.talk.hear(text, u.messageId);
      r.now = headline(live.talk.text) || r.now;
      if (this.now() - live.shown < 900 * this.pace) return;
      live.shown = this.now();
      this.touch(t, true);
    } else if (u.sessionUpdate === "user_message_chunk") live.extra = live.extra.filter((x) => x !== text);
    else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") {
      const a = describe(u, r.path);
      if (a && u.toolCallId && !live.steps.has(u.toolCallId)) {
        live.steps.add(u.toolCallId);
        live.denied = false;
        addActivity(r, a, this.now());
        live.talk.step(a.kind);
        this.touch(t, true);
      }
      if (u.status === "completed" && (a?.kind === "edit" || a?.kind === "run")) {
        if (a.kind === "edit") this.note(r, u);
        this.queueFiles(t);
      }
    }
  }
  /** 不是 Git 目录时，从会话里记录改过的文件 */
  note(r, u) {
    if (r.base) return;
    for (const l of u.locations ?? []) {
      const file2 = relative(String(l.path ?? ""), r.path);
      if (file2 && !r.files.some((f) => f.path === file2)) r.files.push({ path: file2, add: -1, del: -1 });
    }
  }
  /** 一轮结束，决定是等确认、等验收还是失败 */
  settle(t, o, denied = false) {
    const r = t.run;
    const { done } = splitMark(o.last);
    const text = said(o.last);
    if (text && !denied) r.result = text;
    r.outside = void 0;
    if (o.error) {
      const why = explain(o.error);
      (r.messages ??= []).push({ role: "error", text: why });
      this.pend(t, "failed", why, { kind: "fail", text: "执行失败" });
      if (signedOut(o.error)) this.agyAt = 0;
    } else if (o.stop === "cancelled") this.pend(t, "stopped", "执行被中断，会话仍然保留，可以继续。", { kind: "stop", text: "执行被中断" });
    else if (o.stop && STOPS[o.stop]) this.pend(t, "paused", STOPS[o.stop], { kind: "ask", text: "agy 停下了" });
    else if (denied) this.pend(t, "paused", "你拒绝了这项操作，agy 就停了下来。可以告诉它换一种做法，或者编辑任务后重新执行。", { kind: "ask", text: "agy 停下了，等你说明下一步" });
    else if (!done && asksQuestion(text)) this.pend(t, "question", text, { kind: "ask", text: "等你确认" });
    else if (!done && text && !r.reported) this.pend(t, "paused", text, { kind: "ask", text: "agy 停下了，没有报告任务完成" });
    else this.pend(t, "review", text || "本轮执行已结束，请检查结果。", { kind: "done", text: "本轮执行结束" });
    if (done && !o.error && o.stop !== "cancelled") r.reported = true;
    void this.collect(t);
  }
  pend(t, reason2, ask, feed2) {
    const r = t.run;
    const now = this.now();
    Object.assign(r, { ask, endedAt: now });
    pushFeed(r, { at: now, ...feed2 });
    Object.assign(t, { status: "pending", reason: reason2, doneAt: void 0 });
    this.touch(t);
  }
  /* ---------- 请求与答复 ---------- */
  asked(t, live, n) {
    const a = toRequest(n.method, n.params ?? {}, `${live.run.startedAt.toString(36)}:${live.turn}:${n.id}`, live.run.path);
    if (!a) return live.link.refuse(n.id);
    if (t.access === "full" && a.request.kind !== "question" && a.decide) {
      const reply = a.decide(a.request.always ? "always" : "allow");
      queueMicrotask(() => {
        if (!live.over) live.link.answer(n.id, reply);
      });
      pushFeed(live.run, { at: this.now(), kind: "reply", text: "已按完全放行自动通过", detail: this.what(a) });
      this.touch(t, true);
      return;
    }
    const item = { ...a, rpc: n.id };
    if (live.asked) live.queue.push(item);
    else this.show(t, live, item);
  }
  /** 展示授权或提问，独立建单会话通过专用事件通知看板 */
  show(t, live, item) {
    live.asked = item;
    live.run.request = item.request;
    const q = item.request.kind === "question";
    this.pend(t, q ? "question" : "permission", askText(item.request), { kind: "ask", text: q ? "提出问题" : "请求授权", detail: this.what(item) });
    if (live.prompt) this.d.post("promptRequests", this.promptRequests());
  }
  what = (a) => a.request.what ? cut(a.request.what.split("\n")[0], 160) : void 0;
  /** 处理当前请求后切到下一项或清空对应的会话请求 */
  next(t, live) {
    live.asked = void 0;
    live.run.request = void 0;
    const more = live.queue.shift();
    if (more) return this.show(t, live, more);
    Object.assign(live.run, { ask: void 0, endedAt: void 0, now: "正在思考" });
    Object.assign(t, { status: "running", reason: void 0 });
    this.touch(t);
    if (live.prompt) this.d.post("promptRequests", this.promptRequests());
  }
  /** 校验答复与当前待处理请求一致，建单会话只从运行中的连接取回 */
  pending(id, request) {
    this.writable();
    const live = this.lives.get(id);
    const t = live?.prompt ?? this.need(id);
    if (!live?.asked || live.asked.request.id !== request) throw new UserError("这项请求已经处理过了", "conflict");
    return { t, live, a: live.asked };
  }
  decide(id, request, decision) {
    const { t, live, a } = this.pending(id, request);
    const text = { allow: "你允许了一次", always: "你允许了以后的同类操作", deny: "你拒绝了请求" }[decision];
    if (!a.decide || !text) throw new UserError("这项请求需要填写内容", "invalid_params");
    live.link.answer(a.rpc, a.decide(decision));
    live.denied = decision === "deny";
    pushFeed(live.run, { at: this.now(), kind: "reply", text, detail: this.what(a) });
    this.next(t, live);
    return this.view(t);
  }
  answer(id, request, answers) {
    const { t, live, a } = this.pending(id, request);
    if (!a.answer) throw new UserError("这项请求不需要填写内容", "invalid_params");
    live.link.answer(a.rpc, a.answer(Object.fromEntries(Object.entries(answers ?? {}).map(([k, v]) => [k, String(v).slice(0, 4e3)]))));
    pushFeed(live.run, { at: this.now(), kind: "reply", text: "你回答了问题" });
    this.next(t, live);
    return this.view(t);
  }
  /** 让正在进行的一轮停下并关闭它的进程 */
  async halt(t, live) {
    live.over = true;
    for (const a of [live.asked, ...live.queue]) if (a) live.link.answer(a.rpc, a.cancel);
    live.link.tell("session/cancel", { sessionId: live.run.thread });
    await this.wait(900);
    this.end(t, live);
  }
  stop(id) {
    return this.exclusive(id, async () => {
      const t = this.need(id);
      const live = this.lives.get(id);
      if (t.run?.client) throw new UserError("任务在客户端会话里执行，请打开会话后停止");
      if (t.run?.outside) throw new UserError("这一轮在终端里进行，请到终端窗口里停止");
      if (live) await this.halt(t, live);
      else if (t.status !== "running") throw new UserError("任务没有在执行", "conflict");
      this.pend(t, "stopped", "执行已中断，会话仍然保留。请检查已经写入的改动，再决定继续会话、重新执行或标记完成。", { kind: "stop", text: "你停止了执行" });
      void this.collect(t);
      return this.view(t);
    });
  }
  async reply(id, text, as = "你回复了 agy") {
    const msg = String(text ?? "").trim().slice(0, 1e4);
    if (!msg) throw new UserError("请填写内容", "invalid_params");
    return this.exclusive(id, async () => {
      const t = this.need(id);
      const r = t.run;
      if (!r?.thread || t.status === "todo" || t.archivedAt) throw new UserError("任务当前不能回复", "conflict");
      if (r.request) throw new UserError("请先处理上面的请求", "conflict");
      const live = this.lives.get(id);
      if (live) {
        let failed;
        live.extra.push(msg);
        const sent = this.prompt(t, live, await this.input(msg), (e) => failed = e);
        await Promise.race([sent, this.wait(500)]);
        if (failed) {
          live.extra = live.extra.filter((x) => x !== msg);
          throw new UserError("发送失败：" + explain(failed));
        }
        ;
        (r.said ??= []).push(brief(msg));
        live.talk.user(msg);
        pushFeed(r, { at: this.now(), kind: "reply", text: "你补充了要求", detail: cut(msg, 160) });
        return this.view(this.touch(t));
      }
      const client2 = r.client || !live ? this.clientOr() : void 0;
      if (client2) return this.replyInClient(t, r, msg, as, client2);
      if (r.outside || await this.talks.busy(r.thread)) throw new UserError("这个会话正在终端里打开。请在终端里回复，或者关闭那个窗口后再从这里回复。", "conflict");
      const before = r.now;
      let link;
      try {
        const cwd = await isDir(r.path) ? r.path : void 0;
        link = await this.d.connect(cwd, t.access === "full");
        const s2 = await link.call("session/resume", { sessionId: r.thread, cwd: r.path, mcpServers: [] }, 12e4);
        await this.setup(t, link, { ...s2, sessionId: r.thread });
        r.now = "正在处理你的回复";
        const list2 = r.messages ??= [];
        list2.push({ role: "user", text: cut(msg, 4e3) });
        pushFeed(r, { at: this.now(), kind: "reply", text: as, detail: cut(msg, 160) });
        try {
          await this.begin(t, r, link, [...r.unsent ?? [], msg].join("\n\n"));
          r.unsent = void 0;
        } catch (e) {
          list2.pop();
          r.feed.shift();
          throw e;
        }
        return this.view(this.touch(t));
      } catch (e) {
        await link?.close();
        r.now = before;
        this.touch(t);
        if (e instanceof UserError) throw e;
        if (/failed to read session|not found|no such/i.test(textOf(e))) throw new UserError("原来的会话已经不在，请重新执行");
        throw new UserError("发送失败：" + explain(e));
      }
    });
  }
  /* ---------- 客户端里的会话 ---------- */
  /** 在客户端会话里继续，以前的命令行会话先转到客户端 */
  async replyInClient(t, r, msg, as, client2) {
    try {
      await this.moveToClient(t, r, client2);
      const [model] = await this.modelsIn(client2, t.model, t.effort);
      await client2.send(r.thread, [...r.unsent ?? [], msg].join("\n\n"), model);
    } catch (e) {
      throw e instanceof UserError ? e : new UserError("发送失败：" + textOf(e));
    }
    r.unsent = void 0;
    this.toldAt.set(t.id, this.now());
    (r.messages ??= []).push({ role: "user", text: cut(msg, 4e3) });
    pushFeed(r, { at: this.now(), kind: "reply", text: as, detail: cut(msg, 160) });
    Object.assign(r, { outside: true, endedAt: void 0, ask: void 0, mark: void 0, now: "正在处理你的回复" });
    Object.assign(t, { status: "running", reason: void 0, doneAt: void 0 });
    return this.view(this.touch(t));
  }
  /** 把任务以前的命令行会话转成客户端会话，任务状态不变 */
  async moveToClient(t, r, client2) {
    if (r.client) return;
    if (await this.talks.busy(r.thread)) throw new UserError("这个会话正在别的窗口里打开，请先关闭那个窗口");
    await client2.adopt(r.thread);
    const state = (await client2.list()).get(r.thread);
    Object.assign(r, { client: true, outside: void 0, seen: state?.steps, mark: state && this.markOf(state) });
    await client2.rename(r.thread, this.talkTitle(t)).catch((e) => this.log("修改会话名称失败：" + textOf(e)));
    this.log(`任务 ${code(t)} 的会话已转到客户端：${r.thread}`);
    this.touch(t, true);
  }
  /** 让客户端里的看板页面跳转，direct 表示请求就来自这个页面，由它自己跳转。没有页面时返回未发送，由界面提示到左侧栏查找 */
  jump(conversation, direct) {
    const sent = direct || !!this.d.client?.page;
    if (sent && !direct) this.d.post("jump", { conversation, at: this.now() });
    return { conversation, sent };
  }
  markOf = (s2) => `${s2.steps}:${s2.running}:${s2.waiting}`;
  /** 读取客户端会话的进度，用户直接在会话里继续时也会发现。客户端退出一段时间后，把执行中的任务标为中断 */
  async follow() {
    const { client: client2 } = this.d;
    if (!client2 || this.following || this.store.readOnly) return;
    const list2 = [...this.store.tasks.values()].filter((t) => t.run?.client && t.run.thread && !t.archivedAt && !this.busy.has(t.id));
    this.postMeta();
    if (client2.on) this.clientAt = this.now();
    if (!list2.length) return;
    this.following = true;
    try {
      if (!client2.on) {
        this.clientAt ||= this.now();
        if (this.now() - this.clientAt < CLIENT_LOST * this.pace) return;
        for (const t of list2.filter((t2) => t2.status === "running")) {
          Object.assign(t.run, { mark: "", outside: void 0 });
          this.pend(t, "lost", "Antigravity 客户端已经关闭，执行中断。会话仍然保留，重新打开客户端后可以继续。", { kind: "fail", text: "客户端已关闭" });
          this.log(`客户端已关闭，任务 ${code(t)} 中断`);
        }
        return;
      }
      const states = await client2.list();
      for (const t of list2) {
        const r = t.run;
        const state = states.get(r.thread);
        if (!state) {
          if (t.status === "running" && this.now() - (this.toldAt.get(t.id) ?? r.startedAt) > CLIENT_START * this.pace) {
            r.outside = void 0;
            this.pend(t, "lost", "客户端里已经没有这个会话，可以重新执行。", { kind: "fail", text: "会话已被删除" });
          }
          continue;
        }
        const idle2 = !state.running && !state.waiting;
        if (idle2 && r.mark === this.markOf(state)) continue;
        if (idle2 && r.mark === void 0 && t.status !== "running") {
          Object.assign(r, { mark: this.markOf(state), seen: state.steps });
          this.touch(t, true);
          continue;
        }
        await this.track(t, r, state, client2).catch((e) => this.log(`读取任务 ${code(t)} 的客户端会话失败：${textOf(e)}`));
      }
    } catch (e) {
      this.log("读取客户端会话失败：" + textOf(e));
    } finally {
      this.following = false;
    }
  }
  /** 按会话的最新内容更新任务：执行中更新进度，停下后判断结果 */
  async track(t, r, state, client2) {
    let track = this.tracks.get(t.id);
    if (!track) this.tracks.set(t.id, track = new Track());
    await track.sync(client2, r.thread, state.steps);
    if (t.run !== r || this.store.tasks.get(t.id) !== t || this.busy.has(t.id)) return;
    const steps2 = track.list.filter((s2) => !!s2);
    const out = replay(steps2.flatMap((s2) => s2.update ? [s2.update] : []), r.path);
    const raw = steps2.findLast((s2) => s2.error || s2.update)?.error;
    const error = raw && signedOut({ message: raw }) ? "Antigravity 客户端的登录已经失效，请在客户端里重新登录后继续。" : raw;
    r.messages = out.messages;
    let changed = false;
    for (const s2 of steps2.slice(Math.min(r.seen ?? 0, steps2.length))) {
      const a = s2.update?.sessionUpdate === "tool_call" && describe(s2.update, r.path);
      if (!a) continue;
      addActivity(r, a, s2.at || this.now());
      if (a.kind === "edit") this.note(r, s2.update);
      if (a.kind === "edit" || a.kind === "run") changed = true;
    }
    r.seen = steps2.length;
    if (changed) this.queueFiles(t);
    if (state.running || state.waiting) {
      if (t.status !== "running") pushFeed(r, { at: this.now(), kind: "reply", text: "你在客户端会话里继续了任务" });
      Object.assign(r, { outside: true, endedAt: void 0, ask: void 0, mark: void 0, now: this.nowIn(steps2, state, r) });
      const moved = t.status !== "running";
      Object.assign(t, { status: "running", reason: void 0, doneAt: void 0 });
      this.touch(t, !moved);
      return;
    }
    const last = steps2.at(-1);
    const told = Math.max(this.toldAt.get(t.id) ?? 0, r.startedAt);
    if (t.status === "running" && !error && last?.update?.sessionUpdate === "user_message_chunk" && this.now() - told < CLIENT_START * this.pace) return;
    r.mark = this.markOf(state);
    this.settle(t, { last: out.last, ...error ? { error: { message: error } } : last?.stopped ? { stop: "cancelled" } : {} });
    this.log(`任务 ${code(t)} 的客户端会话已停下（${t.reason}）`);
  }
  /** 卡片上显示的当前进度：等用户授权、正在说的话、正在做的操作 */
  nowIn(steps2, state, r) {
    const last = steps2.findLast((s2) => s2.update || s2.focus);
    if (state.waiting) {
      const s2 = steps2.findLast((x) => x.waiting) ?? last;
      const a2 = s2?.update?.sessionUpdate === "tool_call" && s2.update.name !== "ask_question" && describe(s2.update, r.path);
      return a2 ? `等你授权：${a2.target || a2.now}` : "等你回答";
    }
    if (last?.focus) return last.focus;
    if (last?.update?.sessionUpdate === "agent_message_chunk") return headline(String(last.update.content.text)) || r.now;
    const a = last?.update?.sessionUpdate === "tool_call" && describe(last.update, r.path);
    return a ? a.now : r.now || "正在思考";
  }
  /* ---------- 在终端里继续的会话 ---------- */
  /** 后台重启后，核对中断时正在进行的任务 */
  async recover(t, resume) {
    const r = t.run;
    r.request = void 0;
    const talk = r.thread && await this.read(r).catch(() => void 0);
    if (t.run !== r || this.lives.has(t.id)) return;
    if (talk) r.messages = talk.messages;
    if (talk && splitMark(talk.last).done) {
      this.settle(t, { last: talk.last });
      return void this.stamp(t, r);
    }
    this.pend(t, "lost", "看板的后台中途退出，任务还没有做完。会话仍然保留，可以继续。", { kind: "fail", text: "执行中断" });
    void this.collect(t);
    void this.stamp(t, r);
    if (resume && r.thread)
      await this.reply(t.id, "刚才的执行被打断了。请先检查已经完成的部分，再接着完成任务。", "自动接着执行").catch((e) => this.log("自动继续失败：" + textOf(e)));
  }
  /** 读取整个会话。agy 会把以前的内容重放一遍 */
  async read(r) {
    const link = await this.d.connect(this.d.dir);
    try {
      const updates = [];
      link.listen((n) => void (n.id !== void 0 ? link.refuse(n.id) : n.method === "session/update" && updates.push(n.params?.update ?? {})));
      await link.call("session/load", { sessionId: r.thread, cwd: r.path, mcpServers: [] });
      return replay(updates, r.path);
    } finally {
      void link.close();
    }
  }
  /** 定时检查：用户可能在终端里继续了任务。先看文件时间，有变化才读取会话 */
  async look() {
    if (this.looking || this.store.readOnly) return;
    this.looking = true;
    try {
      const list2 = [...this.store.tasks.values()].filter((t) => t.run?.thread && !t.run.client && !t.archivedAt && !this.lives.has(t.id) && !this.busy.has(t.id)).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 60);
      for (const t of list2) {
        const r = t.run;
        const s2 = await this.talks.stamp(r.thread);
        if (!s2 || t.run !== r || this.lives.has(t.id) || this.busy.has(t.id)) continue;
        if (r.stamp === void 0) {
          r.stamp = s2.at;
          this.touch(t, true);
        } else if ((s2.at > r.stamp || r.outside) && this.now() - (this.peeked.get(t.id) ?? 0) > PEEK_GAP * this.pace) {
          this.peeked.set(t.id, this.now());
          await this.peek(t, r, s2).catch((e) => this.log("读取会话失败：" + textOf(e)));
        }
      }
    } finally {
      this.looking = false;
    }
  }
  async peek(t, r, s2) {
    const moved = s2.at > (r.stamp ?? 0);
    const going = s2.open && this.now() - s2.at < QUIET * this.pace;
    if (!moved && going) return;
    const talk = await this.read(r);
    if (t.run !== r || this.lives.has(t.id) || this.busy.has(t.id)) return;
    r.stamp = s2.at;
    const known = r.said ??= [];
    const fresh = talk.users.map(brief);
    if (!r.outside && (fresh.length <= known.length || fresh.at(-1) === known.at(-1))) return void this.touch(t, true);
    r.said = fresh;
    r.messages = talk.messages;
    if (!going) {
      this.settle(t, { last: talk.last });
      return;
    }
    if (!r.outside) {
      if (t.status !== "running") pushFeed(r, { at: this.now(), kind: "reply", text: "你在终端里继续了会话" });
      Object.assign(r, { outside: true, endedAt: void 0, ask: void 0 });
      Object.assign(t, { status: "running", reason: void 0, doneAt: void 0 });
    }
    const last = talk.messages.at(-1);
    r.now = last?.role === "agent" ? headline(last.text) : "终端里的会话正在处理";
    this.queueFiles(t);
    this.touch(t);
  }
  /**
   * 打开任务的会话。连接过客户端时跳转到客户端左侧栏里的会话，以前的命令行会话先转过去；
   * 只用命令行时在终端窗口里打开。embedded 表示从客户端里的看板打开，不能退回到终端；
   * direct 表示由当前页面自己跳转
   */
  async open(id, { embedded = false, direct = false } = {}) {
    const t = this.need(id);
    if (!t.run?.thread) throw new UserError("任务还没有会话");
    const client2 = this.clientOr();
    if (client2) {
      if (!t.run.client && this.lives.has(id)) throw new UserError("任务正在由看板执行，结束或停止后才能打开会话", "conflict");
      await this.exclusive(id, () => this.moveToClient(t, t.run, client2)).catch((e) => {
        this.log(`打开任务 ${code(t)} 的会话失败：${textOf(e)}`);
        throw e instanceof UserError ? e : new UserError("打开会话失败：" + textOf(e));
      });
      this.log(`打开任务 ${code(t)} 的客户端会话：${t.run.thread}`);
      return { ...this.jump(t.run.thread, direct), title: this.talkTitle(t) };
    }
    if (embedded) throw new UserError("看板还没有和客户端的会话连接上，请重启 Antigravity 客户端后再试");
    if (this.lives.has(id)) throw new UserError("任务正在由看板执行。想在终端里继续，请先停止", "conflict");
    this.log(`正在为任务 ${code(t)} 打开独立会话窗口（会话：${t.run.thread}）`);
    await this.talks.show(t.run.thread, t.run.path).catch((e) => {
      this.log(`打开任务 ${code(t)} 独立会话窗口失败：${textOf(e)}`);
      throw new UserError("打开终端失败：" + textOf(e));
    });
    return null;
  }
  async locate(id, file2) {
    const r = this.need(id).run;
    if (!r) throw new UserError("任务还没有执行过");
    const root = await this.git.top(r.path) ?? r.path;
    const full = path8.resolve(root, String(file2));
    if (!within(full, root)) throw new UserError("文件不在项目里", "invalid_params");
    if (!await stat6(full).catch(() => null)) throw new UserError("文件已经不存在");
    return full;
  }
  /** 返回文件位置，由客户端在旁边打开。direct 为真时改为在文件夹里显示 */
  async file(id, file2, direct = false) {
    const full = await this.locate(id, file2);
    if (direct) await (this.d.reveal ?? reveal)(full);
    return { path: full, uri: pathToFileURL2(full).href };
  }
  /* ---------- 文件变更 ---------- */
  queueFiles(t) {
    if (this.filing.has(t.id)) return;
    this.filing.set(
      t.id,
      setTimeout(() => {
        this.filing.delete(t.id);
        void this.collect(t);
      }, FILES_FOR * this.pace)
    );
  }
  async collect(t) {
    const r = t.run;
    if (!r?.base) return;
    const list2 = await this.git.changes(r.path, r.base);
    if (!list2 || t.run !== r) return;
    const files = this.git.sinceBaseline(list2, r.baseline);
    if (JSON.stringify(files) === JSON.stringify(r.files)) return;
    r.files = files;
    this.touch(t, true);
  }
  tidy(id) {
    return this.exclusive(id, async () => {
      const t = this.need(id);
      const r = t.run;
      if (!r?.worktree) throw new UserError("这个任务没有独立的工作树", "conflict");
      if (t.status === "running" || r.request) throw new UserError("任务正在执行，请先停止", "conflict");
      if (!within(r.worktree, this.treeRoot)) throw new UserError("这个目录不是任务看板创建的，不能删除");
      if (await stat6(r.worktree).catch(() => null))
        await this.git.removeTree(r.worktree).catch((e) => {
          const m = textOf(e);
          throw new UserError(/modified or untracked/i.test(m) ? "工作树里还有没提交的改动，请先提交或处理后再删除" : "删除失败：" + m);
        });
      r.worktree = void 0;
      pushFeed(r, { at: this.now(), kind: "other", text: "删除了工作树", detail: `分支 ${r.branch} 仍然保留` });
      return this.view(this.touch(t));
    });
  }
  /* ---------- 完成、归档与撤销 ---------- */
  undoable(id, change) {
    this.writable();
    const t = this.need(id);
    const before = structuredClone(t);
    change(t);
    this.touch(t);
    for (const [k, u] of this.undos) if (this.now() - u.at > UNDO_FOR) this.undos.delete(k);
    const token2 = `${id}:${this.now()}:${this.undos.size}`;
    this.undos.set(token2, { at: this.now(), before });
    return { task: this.view(t), undo: token2 };
  }
  /** 撤销最近一次可撤销的任务状态变更，若撤销的是归档则按配置同步取消归档会话 */
  undo(token2) {
    const u = this.undos.get(token2);
    this.undos.delete(token2);
    if (!u || this.now() - u.at > UNDO_FOR || this.lives.has(u.before.id)) throw new UserError("已经超过可撤销的时间");
    const cur = this.store.tasks.get(u.before.id);
    const unarchiving = !!cur?.archivedAt && !u.before.archivedAt;
    this.store.tasks.set(u.before.id, u.before);
    const view = this.view(this.touch(u.before));
    if (unarchiving) {
      this.log(`撤销任务归档：${code(u.before)}`);
      void this.syncTalkArchive(u.before, false);
    }
    return { task: view };
  }
  idle(id) {
    const t = this.need(id);
    if (t.status === "running" || this.lives.has(id)) throw new UserError("任务正在执行，请先停止或等待结束", "conflict");
  }
  accept(id) {
    this.idle(id);
    return this.undoable(id, (t) => {
      const now = this.now();
      t.run ??= { branch: t.branch, path: t.path, startedAt: now, now: "", calls: [], feed: [], files: [] };
      t.run.endedAt ??= now;
      pushFeed(t.run, { at: now, kind: "done", text: t.run.thread ? "验收通过" : "手动标记完成" });
      Object.assign(t, { status: "done", reason: void 0, doneAt: now });
    });
  }
  reopen(id) {
    this.idle(id);
    return this.undoable(id, (t) => Object.assign(t, { status: "todo", reason: void 0, doneAt: void 0, run: void 0 }));
  }
  /** 归档已完成任务，并在开启同步归档会话时联动归档对应的 Antigravity 会话 */
  archive(id) {
    if (this.need(id).status !== "done") throw new UserError("只有已完成的任务可以归档", "conflict");
    const res = this.undoable(id, (t2) => this.slim(t2));
    const t = this.store.tasks.get(id);
    if (t) {
      this.log(`手动归档任务：${code(t)}`);
      void this.syncTalkArchive(t, true);
    }
    return res;
  }
  /** 归档时精简记录，控制存储占用 */
  slim(t) {
    t.archivedAt = this.now();
    const r = t.run;
    if (!r) return;
    r.messages = r.messages?.slice(-6).map((m) => ({ ...m, text: cut(m.text, 800) }));
    r.baseline = void 0;
    r.feed = r.feed.slice(0, 12).map(({ names: _, ...f }) => f);
    r.files = r.files.slice(0, 50);
  }
  /** 恢复已归档任务到看板，并在开启同步归档会话时联动取消归档对应会话 */
  restore(id) {
    this.writable();
    const t = this.need(id);
    const days = this.store.settings.autoArchiveDays;
    t.archivedAt = void 0;
    if (days && t.doneAt && this.now() - t.doneAt > days * DAY) t.doneAt = this.now();
    this.log(`恢复归档任务：${code(t)}`);
    const view = this.view(this.touch(t));
    void this.syncTalkArchive(t, false);
    return { task: view };
  }
  /** 按同步归档会话开关记下要归档或取消归档的会话并立即尝试一次，待办随任务保存，后台重启后继续 */
  async syncTalkArchive(t, archived) {
    if (!this.store.settings.archiveChatWithTask || !t.run?.thread) {
      if (t.run?.archiving) {
        t.run.archiving = void 0;
        this.archiveRetryAt.delete(t.id);
        this.store.put(t);
        this.d.post("task", this.view(t));
      }
      return;
    }
    t.run.archiving = { to: archived, since: this.now() };
    this.store.put(t);
    this.d.post("task", this.view(t));
    await this.queueTalkArchive(t.id, true);
  }
  /** 等待当前首次会话归档同步尝试完成或到达短超时，返回任务最新摘要视图 */
  async waitArchiveSync(id, timeoutMs = ARCHIVE_SYNC_WAIT) {
    await Promise.race([
      this.archiveJobs.catch(() => {
      }),
      new Promise((resolve) => {
        const timer = setTimeout(resolve, Math.max(10, timeoutMs * this.pace));
        timer.unref?.();
      })
    ]);
    return this.view(this.need(id));
  }
  /** 将任务的会话归档待办排入队列，first 表示首次尝试，失败时记录原因 */
  queueTalkArchive(id, first2 = false) {
    this.archiveRetryAt.set(id, Infinity);
    this.archiveJobs = this.archiveJobs.then(() => this.applyTalkArchive(id, first2)).catch((e) => this.log("同步会话归档异常：" + textOf(e)));
    return this.archiveJobs;
  }
  /** 执行任务当前的会话归档待办，失败时保留待办等待重试，完成或放弃后清除并推送最新状态 */
  async applyTalkArchive(id, first2) {
    if (this.closing) return;
    const t = this.store.tasks.get(id);
    const thread = t?.run?.thread;
    const want = t?.run?.archiving;
    if (!t || !thread || !want) return void this.archiveRetryAt.delete(id);
    const inClient = !!t.run?.client;
    const what = `任务 ${code(t)} 的会话 ${thread}`;
    const verb = want.to ? "归档" : "取消归档";
    const fn = want.to ? this.talks.archive : this.talks.unarchive;
    let note2;
    if (!this.store.settings.archiveChatWithTask) note2 = `「同步归档会话」已关闭，不再${verb}${what}`;
    else if (want.to && [...this.store.tasks.values()].some((o) => o.id !== id && !o.archivedAt && o.run?.thread === thread))
      note2 = `${what}仍被其他未归档任务使用，暂不归档`;
    else
      try {
        note2 = await (inClient ? this.d.client?.archive(thread, want.to) : fn?.call(this.talks, thread)) ? `已同步${verb}${what}` : `没有找到${what}或可用的会话服务，跳过${verb}`;
      } catch (e) {
        const waited = this.now() - want.since;
        if (!(e instanceof NoHub) && waited < ARCHIVE_GIVE_UP) {
          if (first2) this.log(`${what}暂时无法${verb}，稍后自动重试：${textOf(e)}`);
          this.archiveRetryAt.set(id, this.now() + (waited < 36e5 ? ARCHIVE_RETRY : ARCHIVE_RETRY_SLOW));
          return;
        }
        note2 = `放弃${verb}${what}：${textOf(e)}`;
      }
    this.log(note2);
    const cur = this.store.tasks.get(id);
    if (cur?.run?.archiving !== want) return;
    cur.run.archiving = void 0;
    this.archiveRetryAt.delete(id);
    this.store.put(cur);
    this.d.post("task", this.view(cur));
  }
  /** 重试到期的会话归档待办，force 为真时忽略冷却时间立即抢占重试 */
  retryTalkArchives(force = false) {
    if (this.store.readOnly) return;
    const now = this.now();
    for (const t of this.store.tasks.values()) {
      if (!t.run?.archiving) continue;
      const retryAt = this.archiveRetryAt.get(t.id) ?? 0;
      if (retryAt === Infinity) continue;
      if (force || retryAt <= now) void this.queueTalkArchive(t.id);
    }
  }
  /** 删除单个任务并同步清理其独占关联会话，支持任意状态 */
  async delete(id) {
    this.writable();
    const targetId = String(id ?? "").trim();
    this.need(targetId);
    if (this.busy.has(targetId)) throw new UserError("上一步操作还没有完成，请稍候", "conflict");
    return this.removeTasks([targetId], true);
  }
  /** 批量删除任务并同步清理独占关联会话，支持所有任务状态 */
  async deleteMany(ids) {
    this.writable();
    const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).map((x) => String(x ?? "").trim()).filter(Boolean))];
    if (!uniqueIds.length) throw new UserError("请选择要删除的任务", "invalid_params");
    return this.removeTasks(uniqueIds, false);
  }
  /** 统一执行任务删除、运行态中止、引用校验与独占会话清理，不触碰项目代码与工作树 */
  async removeTasks(ids, single) {
    const targets = [];
    const skipped = [];
    const lockedIds = [];
    try {
      for (const id of ids) {
        const t = this.store.tasks.get(id);
        if (!t) {
          if (single) throw new UserError("任务已经不存在", "invalid_params");
          this.log(`批量删除跳过不存在的任务：${id}`);
          continue;
        }
        if (this.busy.has(id)) {
          if (single) throw new UserError("上一步操作还没有完成，请稍候", "conflict");
          skipped.push({ id: t.id, code: code(t), title: t.title, reason: "上一步操作还没有完成，请稍候" });
          this.log(`批量删除跳过操作中的任务：${code(t)}（${t.title}）`);
          continue;
        }
        this.busy.add(id);
        lockedIds.push(id);
        targets.push(t);
      }
      if (!targets.length) {
        if (skipped.length) {
          throw new UserError(skipped[0].reason, "conflict");
        }
        this.log("本次删除无有效目标任务，直接返回空结果");
        return { deletedIds: [], skipped: [], deletedSessions: 0, retainedSessions: 0, sessionFailures: [] };
      }
      const deletingIds = new Set(targets.map((t) => t.id));
      const remainingThreads = /* @__PURE__ */ new Set();
      for (const task of this.store.tasks.values()) {
        if (!deletingIds.has(task.id) && task.run?.thread) remainingThreads.add(task.run.thread);
      }
      const retainedThreads = /* @__PURE__ */ new Set();
      const ownedThreads = /* @__PURE__ */ new Map();
      const clientThreads = new Set(targets.flatMap((t) => t.run?.client && t.run.thread ? [t.run.thread] : []));
      for (const t of targets) {
        const thread = t.run?.thread;
        if (!thread) continue;
        if (remainingThreads.has(thread)) {
          if (!retainedThreads.has(thread)) {
            retainedThreads.add(thread);
            this.log(`保留共享会话 ${thread}（任务 ${code(t)} 删除后仍被其他任务关联）`);
          }
        } else if (!ownedThreads.has(thread)) {
          ownedThreads.set(thread, code(t));
          this.log(`待清理独占会话 ${thread}（关联任务 ${code(t)}）`);
        }
      }
      for (const [token2, item] of this.undos) {
        if (deletingIds.has(item.before.id)) this.undos.delete(token2);
      }
      const deletedIds = [];
      const removedImages = [];
      for (const t of targets) {
        const live = this.lives.get(t.id);
        if (live) {
          this.log(`删除进行中任务前中止执行：${code(t)}（${t.title}）`);
          await this.halt(t, live);
        }
        const postTimer = this.posting.get(t.id);
        if (postTimer) {
          clearTimeout(postTimer);
          this.posting.delete(t.id);
        }
        const fileTimer = this.filing.get(t.id);
        if (fileTimer) {
          clearTimeout(fileTimer);
          this.filing.delete(t.id);
        }
        this.archiveRetryAt.delete(t.id);
        this.tracks.delete(t.id);
        this.toldAt.delete(t.id);
        this.store.remove(t.id);
        deletedIds.push(t.id);
        removedImages.push(...this.imagesOf(t));
        this.d.post("removed", { id: t.id });
        this.log(`已删除任务：${code(t)}（${t.title}）`);
      }
      if (removedImages.length) void this.cleanImages([...new Set(removedImages)]);
      let deletedSessions = 0;
      const sessionFailures = [];
      const missingServiceMsg = "未连接到 Antigravity 会话服务，关联会话未自动删除";
      for (const [sessionId, taskCode] of ownedThreads) {
        if (clientThreads.has(sessionId)) {
          try {
            if (!this.d.client) throw new ClientGone();
            await this.d.client.remove(sessionId);
            if (await this.talks.stamp(sessionId)) await this.talks.delete?.(sessionId);
            deletedSessions++;
            this.log(`已删除任务 ${taskCode} 的客户端会话：${sessionId}`);
          } catch (e) {
            this.log(`删除任务 ${taskCode} 的客户端会话 ${sessionId} 失败：${textOf(e)}`);
            sessionFailures.push({ sessionId, taskCode, message: textOf(e) });
          }
          continue;
        }
        if (!this.talks.delete) {
          this.log(`未配置会话删除能力，跳过清理任务 ${taskCode} 的关联会话：${sessionId}`);
          sessionFailures.push({ sessionId, taskCode, message: missingServiceMsg });
          continue;
        }
        try {
          const ok = await this.talks.delete(sessionId);
          if (ok) {
            deletedSessions++;
            this.log(`已同步删除任务 ${taskCode} 的关联会话：${sessionId}`);
          } else {
            this.log(`未检测到 Antigravity 会话服务凭据，未能删除任务 ${taskCode} 的关联会话：${sessionId}`);
            sessionFailures.push({ sessionId, taskCode, message: missingServiceMsg });
          }
        } catch (e) {
          const message = textOf(e);
          this.log(`删除任务 ${taskCode} 的关联会话 ${sessionId} 失败：${message}`);
          sessionFailures.push({ sessionId, taskCode, message });
        }
      }
      const result = {
        deletedIds,
        skipped,
        deletedSessions,
        retainedSessions: retainedThreads.size,
        sessionFailures
      };
      this.log(
        `任务删除完成：删除 ${deletedIds.length} 个任务，跳过 ${skipped.length} 个，清理会话 ${deletedSessions} 个，保留共享会话 ${retainedThreads.size} 个，会话清理失败 ${sessionFailures.length} 个`
      );
      return result;
    } finally {
      for (const id of lockedIds) this.busy.delete(id);
    }
  }
  imagesOf(t) {
    return [...t.images ?? [], ...(t.accept ?? []).flatMap((a) => a?.images ?? [])];
  }
  /** 清理没有任务使用的图片。复制出来的任务、可撤销的旧内容和未提交的表单也算在用 */
  async cleanImages(only) {
    if (this.store.readOnly || only?.length === 0) return;
    const used = new Set([...this.store.tasks.values(), ...[...this.undos.values()].map((u) => u.before)].flatMap((t) => this.imagesOf(t)));
    for (const ui of Object.values(this.ui)) {
      const draft = ui?.modal?.init;
      if (draft) for (const id of this.imagesOf({ images: draft.images, accept: [...draft.accept ?? [], ...draft.line ? [draft.line] : []] })) used.add(id);
    }
    await this.images.clean(used, only).catch((e) => this.log("清理图片失败：" + textOf(e)));
  }
  /** 保存看板设置，支持兼容单传自动归档天数或按字段增量更新归档与新建任务默认配置 */
  saveSettings(input) {
    this.writable();
    const patch = typeof input === "number" ? { autoArchiveDays: input } : input ?? {};
    const days = patch.autoArchiveDays ?? this.store.settings.autoArchiveDays;
    if (![0, 3, 7, 30].includes(days)) throw new UserError("不支持的天数", "invalid_params");
    const archiveChatWithTask = typeof patch.archiveChatWithTask === "boolean" ? patch.archiveChatWithTask : this.store.settings.archiveChatWithTask;
    const hasTaskDefaults = Object.hasOwn(patch, "taskDefaults");
    const taskDefaults = hasTaskDefaults ? patch.taskDefaults === null ? void 0 : normalizeTaskDefaults(patch.taskDefaults) : this.store.settings.taskDefaults;
    this.store.settings = {
      autoArchiveDays: days,
      archiveChatWithTask,
      ...taskDefaults ? { taskDefaults } : {}
    };
    this.store.saveMeta();
    this.log(
      `更新看板设置：autoArchiveDays=${days}，archiveChatWithTask=${archiveChatWithTask}，taskDefaults=${JSON.stringify(taskDefaults ?? null)}`
    );
    this.sweep();
    this.postMeta();
    return this.store.settings;
  }
  /** 自动归档已到期的已完成任务，并按配置同步归档会话 */
  sweep() {
    const days = this.store.settings.autoArchiveDays;
    if (!days || this.store.readOnly) return;
    for (const t of this.store.tasks.values()) {
      if (t.status !== "done" || t.archivedAt || !t.doneAt || this.now() - t.doneAt <= days * DAY) continue;
      this.slim(t);
      this.touch(t);
      this.log(`到期自动归档任务：${code(t)}`);
      void this.syncTalkArchive(t, true);
    }
  }
};

// src/service/api.ts
var Feed = class {
  list = [];
  // 用时间作起点，后台重启后旧序号一定对不上，界面会重新读取
  seq = Date.now() * 1e3;
  push(...change) {
    this.list.push({ seq: ++this.seq, change });
    if (this.list.length > 400) this.list.splice(0, 200);
  }
  get last() {
    return this.seq;
  }
  since(n) {
    const from = Number(n);
    const first2 = this.list[0]?.seq ?? this.seq + 1;
    if (!(from <= this.seq) || from < first2 - 1) return { seq: this.seq, list: [], reset: true };
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const { seq, change } of [...this.list].reverse()) {
      if (seq <= from) break;
      const key = change[0] === "task" || change[0] === "removed" ? change[1].id : change[0] === "meta" ? "meta" : change[0] === "update" ? "update" : String(seq);
      if (!seen.has(key)) out.unshift(change);
      seen.add(key);
    }
    return { seq: this.seq, list: out };
  }
};
var where = (p) => ["page", "side", "web"].includes(p?.where) ? p.where : "page";
function makeApi(s2, feed2, saveUi = () => {
}, updater2) {
  const table = {
    snapshot: async (p) => {
      const seq = feed2.last;
      return { ...await s2.snapshot(where(p)), seq };
    },
    events: (p) => feed2.since(p.since),
    refresh: async () => {
      await s2.refresh(true);
      return s2.meta();
    },
    detail: (p) => s2.detail(p.id),
    "ui.save": (p) => {
      const { where: _, ...ui } = p;
      s2.ui = { ...s2.ui, [where(p)]: ui };
      saveUi(s2.ui);
      return null;
    },
    "settings.save": (p) => s2.saveSettings({
      ...typeof p.autoArchiveDays === "number" ? { autoArchiveDays: p.autoArchiveDays } : {},
      ...typeof p.archiveChatWithTask === "boolean" ? { archiveChatWithTask: p.archiveChatWithTask } : {},
      ...Object.hasOwn(p, "taskDefaults") ? { taskDefaults: p.taskDefaults } : {}
    }),
    // 使用与会话工具相同的模型与权限解析，刷新后再校验所选工作区
    "prompt.start": async (p) => {
      await s2.refresh();
      const defaults = s2.store.settings.taskDefaults;
      return s2.startPrompt(p, { ...modelFor(s2, defaults, {}), access: accessFor(s2, defaults) }, !!p.direct);
    },
    "task.save": async ({ where: at, ...p }) => {
      const r = await s2.save(p);
      const ui = s2.ui[where({ where: at })];
      if (ui?.modal) {
        ui.modal = null;
        saveUi(s2.ui);
      }
      return r;
    },
    "task.patch": (p) => s2.patch(p.id, p),
    "task.run": (p) => s2.run(p.id, p.mode === "new" ? "new" : "here"),
    "task.stop": (p) => s2.stop(p.id),
    "task.reply": (p) => s2.reply(p.id, p.text),
    "task.decide": (p) => s2.decide(p.id, p.request, p.decision),
    "task.answer": (p) => s2.answer(p.id, p.request, p.answers),
    "task.open": (p) => s2.open(p.id, { embedded: !!p.embedded, direct: !!p.direct }),
    "task.tidy": (p) => s2.tidy(p.id),
    "task.accept": (p) => s2.accept(p.id),
    "task.reopen": (p) => s2.reopen(p.id),
    "task.archive": async (p) => {
      const res = s2.archive(p.id);
      return { ...res, task: await s2.waitArchiveSync(p.id) };
    },
    "task.restore": async (p) => {
      s2.restore(p.id);
      return { task: await s2.waitArchiveSync(p.id) };
    },
    "task.delete": (p) => s2.delete(p.id),
    "task.deleteMany": (p) => s2.deleteMany(Array.isArray(p.ids) ? p.ids : []),
    "task.undo": async (p) => {
      const res = s2.undo(p.token);
      return { task: await s2.waitArchiveSync(res.task.id) };
    },
    "image.put": (p) => s2.images.put(p),
    "image.thumb": (p) => s2.images.thumb(p.id),
    "image.read": (p) => s2.images.read(p.id, Number(p.i) || 0),
    "file.open": (p) => s2.file(p.id, p.path, !!p.direct),
    "folder.recent": () => s2.recent(),
    "folder.list": (p) => s2.folders(p.path),
    "project.add": (p) => s2.addProject(p.path),
    "project.remove": (p) => s2.dropProject(p.id),
    "update.status": () => updater2?.status() ?? { phase: "idle", currentVersion: true ? "1.5.0" : "1.1.0", available: false },
    "update.check": (p) => updater2?.check({ force: !!p.force, silent: !!p.silent }) ?? { phase: "idle", currentVersion: true ? "1.5.0" : "1.1.0", available: false },
    "update.install": () => updater2?.install() ?? { phase: "idle", currentVersion: true ? "1.5.0" : "1.1.0", available: false },
    "update.dismiss": (p) => updater2?.dismiss(typeof p.version === "string" ? p.version : void 0) ?? { phase: "idle", currentVersion: true ? "1.5.0" : "1.1.0", available: false },
    "tool.create": (p) => create(s2, p),
    "tool.list": (p) => list(s2, p)
  };
  return async (method, params) => {
    const fn = Object.hasOwn(table, method) ? table[method] : void 0;
    if (!fn) throw new UserError(`不支持的操作 ${method}`, "invalid_params");
    return fn(params ?? {});
  };
}
var STATUS = { todo: "未开始", running: "进行中", pending: "待处理", done: "已完成" };
var line = (t) => ({ code: code(t), title: t.title, project: t.projectName, status: STATUS[t.status], priority: t.priority, due: t.due, waiting_for: t.status === "pending" ? t.run?.ask?.slice(0, 300) : void 0 });
var PRIORITIES2 = /* @__PURE__ */ new Set(["urgent", "high", "normal", "low"]);
var ACCESS_SET2 = /* @__PURE__ */ new Set(["ask", "edit", "auto", "full"]);
function modelFor(s2, defaults, requested) {
  const { models, model: agyDefault } = s2.agy;
  const findModel = (val) => {
    const q = val?.trim();
    if (!q) return void 0;
    return models.find((m) => m.id === q || m.name.toLowerCase() === q.toLowerCase());
  };
  const has = (id) => models.some((m) => m.id === id);
  const reqModel = findModel(requested.model);
  const defModel = defaults?.model && has(defaults.model) ? defaults.model : void 0;
  let model;
  if (reqModel) model = reqModel.id;
  else if (defModel) model = defModel;
  else if (!models.length || !agyDefault || has(agyDefault)) model = void 0;
  else model = models[0].id;
  const targetObj = findModel(model ?? agyDefault);
  const validEffort = (val) => {
    const q = val?.trim();
    if (!q) return void 0;
    if (!targetObj?.efforts.length || targetObj.efforts.includes(q)) return q;
    return void 0;
  };
  const effort = validEffort(requested.effort) ?? (reqModel && reqModel.id !== defModel ? void 0 : validEffort(defaults?.effort));
  return { model, effort };
}
function accessFor(s2, defaults, requested) {
  const pick = (val) => {
    if (!val || !ACCESS_SET2.has(val)) return void 0;
    const a = val;
    if (a === "auto" && !s2.agy.auto) return void 0;
    return a;
  };
  return pick(requested?.trim()) ?? pick(defaults?.access) ?? "full";
}
async function create(s2, p) {
  await s2.refresh();
  const rawWant = String(p.project ?? "").trim();
  const want = rawWant === "当前会话项目" || rawWant.toLowerCase() === "current" ? "" : rawWant;
  const flat2 = (x) => x.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();
  const snap = await s2.snapshot();
  const last = snap.prefer;
  const defaults = snap.settings.taskDefaults;
  const byPath = s2.workspaces.filter((w2) => want && (flat2(want) + "/").startsWith(flat2(w2.path) + "/")).sort((a, b) => b.path.length - a.path.length)[0];
  const named = want && !byPath ? findProjects(s2.projects, want) : [];
  const exact = named.filter((x) => x.name.toLowerCase() === want.toLowerCase());
  const pick = exact.length === 1 ? exact[0] : named.length === 1 ? named[0] : void 0;
  if (want && !byPath && !named.length && path9.isAbsolute(want)) {
    const { id } = await s2.addProject(want);
    return create(s2, { ...p, project: id });
  }
  const w = byPath ?? (pick && s2.workspaces.find((x) => x.projectId === pick.id)) ?? (want ? void 0 : s2.workspaces.find((x) => x.id === last.workspaceId) ?? s2.workspaces[0]);
  if (!w) throw new UserError(`请指定项目。可选：${(named.length ? named : s2.projects).slice(0, 30).map((x) => x.name).join("、") || "还没有项目，请先在看板里添加"}`, "invalid_params");
  const rawPriority = typeof p.priority === "string" ? p.priority : void 0;
  const priority = rawPriority && PRIORITIES2.has(rawPriority) ? rawPriority : defaults?.priority ?? "normal";
  const chosenModel = modelFor(s2, defaults, {
    model: typeof p.model === "string" ? p.model : void 0,
    effort: typeof p.effort === "string" ? p.effort : void 0
  });
  const access3 = accessFor(s2, defaults, typeof p.access === "string" ? p.access : void 0);
  const rawSessionId = typeof p.sessionId === "string" && p.sessionId.trim() ? p.sessionId.trim() : typeof p.conversationId === "string" && p.conversationId.trim() ? p.conversationId.trim() : "";
  const r = await s2.save({
    title: p.title,
    desc: p.description ?? "",
    accept: (Array.isArray(p.acceptance) ? p.acceptance : []).map((text) => ({ text: String(text), done: false })),
    projectId: w.projectId,
    workspaceId: w.id,
    ...chosenModel,
    access: access3,
    priority,
    worktree: !!p.worktree,
    start: p.start,
    due: p.due,
    run: rawSessionId ? false : !!p.run,
    ...rawSessionId ? { sessionId: rawSessionId } : {}
  });
  const created = s2.store.tasks.get(r.task.id);
  console.info(
    `agy-tasks tool.create 已建单：${code(created)} ${created.title}（${created.projectName}，model=${created.model ?? "default"}，effort=${created.effort ?? "default"}，access=${created.access}，priority=${created.priority}，run=${!rawSessionId && !!p.run}${rawSessionId ? `，sessionId=${created.run?.thread ?? rawSessionId}` : ""}）`
  );
  return { ...line(created), ...rawSessionId ? { sessionId: created.run?.thread ?? rawSessionId } : {}, error: r.error };
}
function list(s2, p) {
  const all = [...s2.store.tasks.values()].filter((t) => !t.archivedAt && (!p.status || t.status === p.status)).sort((a, b) => b.updatedAt - a.updatedAt);
  return { total: all.length, tasks: all.slice(0, 50).map(line) };
}

// src/service/files.ts
import { createHash, randomBytes } from "node:crypto";
import { mkdir as mkdir4, readdir as readdir3, readFile as readFile5, rename as rename2, rm as rm4, writeFile as writeFile2 } from "node:fs/promises";
import os6 from "node:os";
import path10 from "node:path";
var dataDir = () => path10.resolve(process.env.AGY_TASKS_HOME || path10.join(os6.homedir(), ".agy-tasks"));
var socketPath = (dir2) => {
  const id = createHash("sha256").update(path10.resolve(dir2).toLowerCase()).digest("hex").slice(0, 16);
  return process.platform === "win32" ? `\\\\.\\pipe\\agy-tasks-${id}` : path10.join(os6.tmpdir(), `agy-tasks-${id}.sock`);
};
var pause2 = (ms) => new Promise((r) => setTimeout(r, ms));
async function writeAtomic(file2, text, mode) {
  const tmp = `${file2}.${process.pid}.tmp`;
  await writeFile2(tmp, text, { mode });
  for (let i = 0; ; i++)
    try {
      return await rename2(tmp, file2);
    } catch (e) {
      if (i >= 8 || !["EPERM", "EACCES", "EBUSY"].includes(e.code ?? "")) {
        await rm4(tmp, { force: true });
        throw e;
      }
      await pause2(20 << i);
    }
}
function fileKV(dir2) {
  const file2 = (key) => path10.join(dir2, key.replace(/:/g, "~") + ".json");
  return {
    async get(key) {
      const text = await readFile5(file2(key), "utf8").catch((e) => {
        if (e.code === "ENOENT") return null;
        throw e;
      });
      return text === null ? null : JSON.parse(text);
    },
    async set(key, value) {
      await mkdir4(dir2, { recursive: true });
      await writeAtomic(file2(key), JSON.stringify(value));
    },
    delete: (key) => rm4(file2(key), { force: true }),
    keys: async () => (await readdir3(dir2).catch(() => [])).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5).replace(/~/g, ":"))
  };
}
async function secret(dir2) {
  const file2 = path10.join(dir2, "token");
  const read = () => readFile5(file2, "utf8").then((s2) => s2.trim(), () => "");
  const old = await read();
  if (old) return old;
  await mkdir4(dir2, { recursive: true });
  await writeFile2(file2, randomBytes(24).toString("hex"), { flag: "wx", mode: 384 }).catch(() => {
  });
  for (let i = 0; i < 20; i++) {
    const s2 = await read();
    if (s2.length === 48) return s2;
    await pause2(25);
  }
  throw new Error("无法读取任务看板的数据目录");
}

// src/shared/update.ts
var UPDATE_INTERVAL_MS = 2 * 60 * 60 * 1e3;
var UPDATE_RETRY_MS = 10 * 60 * 1e3;
var UPDATE_INITIAL_DELAY_MS = 10 * 1e3;
var UPDATE_POLL_TICK_MS = 5 * 60 * 1e3;
var TRUSTED_DOWNLOAD_HOSTS = /* @__PURE__ */ new Set([
  "github.com",
  "objects.githubusercontent.com",
  "release-assets.githubusercontent.com",
  "github-releases.githubusercontent.com"
]);
function normalizeVersion(raw) {
  const parts = parseVersion(raw);
  return parts ? `${parts[0]}.${parts[1]}.${parts[2]}` : "";
}
function parseVersion(raw) {
  const m = /^\s*v?(\d+)\.(\d+)\.(\d+)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?\s*$/.exec(String(raw ?? ""));
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return 0;
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}
function isNewerVersion(remote, current2) {
  return compareVersions(remote, current2) > 0;
}
function isTrustedReleaseUrl(rawUrl, repo) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    const host = u.hostname.toLowerCase();
    if (!TRUSTED_DOWNLOAD_HOSTS.has(host)) return false;
    if (host === "github.com") {
      const prefix = `/${repo.toLowerCase()}/releases/`;
      return u.pathname.toLowerCase().startsWith(prefix);
    }
    return true;
  } catch {
    return false;
  }
}
function isValidSha256(value) {
  return /^[0-9a-f]{64}$/i.test(String(value ?? "").trim());
}
function parseSha256Sums(content, filename) {
  const target = filename.trim().toLowerCase();
  for (const line2 of String(content ?? "").split(/\r?\n/)) {
    const m = /^\s*([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line2);
    if (!m) continue;
    const name = m[2].split(/[\\/]/).pop()?.toLowerCase();
    if (name === target) return m[1].toLowerCase();
  }
  return "";
}
function summarizeReleaseNotes(notes, maxLines = 4, maxChars = 220) {
  const lines2 = String(notes ?? "").replace(/\r\n/g, "\n").split("\n").map((line2) => line2.replace(/^\s*#{1,6}\s*/, "").replace(/^\s*[-*•]\s*/, "").replace(/\*\*(.+?)\*\*/g, "$1").trim()).filter((line2) => line2 && !/^v?\d+\.\d+\.\d+/.test(line2) && !/^---+$/.test(line2));
  const picked = lines2.slice(0, maxLines).join("\n");
  if (!picked) return "包含最新功能改进与问题修复";
  return picked.length > maxChars ? `${picked.slice(0, maxChars - 1)}…` : picked;
}

// src/service/updater.ts
import { execFile as execFile6 } from "node:child_process";
import { createHash as createHash2 } from "node:crypto";
import { existsSync } from "node:fs";
import { access as access2, cp as cp2, mkdir as mkdir6, readdir as readdir4, readFile as readFile6, rm as rm5 } from "node:fs/promises";
import os7 from "node:os";
import path12 from "node:path";

// src/service/http.ts
import { execFile as execFile5 } from "node:child_process";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
var PROXY_CACHE_TTL_MS = 3e4;
var MAX_REDIRECTS = 5;
var cachedSystemProxy;
function parseProxyUrl(raw, bypass = [], source = "env") {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (trimmed.includes("=") && !trimmed.includes("://")) {
    const map = /* @__PURE__ */ new Map();
    for (const part of trimmed.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      map.set(part.slice(0, idx).trim().toLowerCase(), part.slice(idx + 1).trim());
    }
    candidate = map.get("https") || map.get("http") || "";
    if (!candidate) return null;
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(candidate) ? candidate : `http://${candidate}`;
  try {
    const parsed = new URL(withScheme);
    if (!["http:", "https:"].includes(parsed.protocol)) return null;
    const host = parsed.hostname;
    const port = Number(parsed.port) || (parsed.protocol === "https:" ? 443 : 80);
    if (!host || !port) return null;
    const auth = parsed.username || parsed.password ? `Basic ${Buffer.from(`${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`).toString("base64")}` : void 0;
    return { url: `${parsed.protocol}//${host}:${port}`, host, port, auth, bypass, source };
  } catch {
    return null;
  }
}
function shouldBypassProxy(hostname, bypass) {
  const host = hostname.toLowerCase();
  for (const item of bypass) {
    const rule = item.trim().toLowerCase();
    if (!rule) continue;
    if (rule === "*") return true;
    if (rule === "<local>" && !host.includes(".")) return true;
    if (rule.startsWith("*.")) {
      const suffix = rule.slice(1);
      if (host.endsWith(suffix) || host === suffix.slice(1)) return true;
      continue;
    }
    if (rule.startsWith(".")) {
      if (host.endsWith(rule) || host === rule.slice(1)) return true;
      continue;
    }
    if (host === rule || host.endsWith(`.${rule}`)) return true;
  }
  return false;
}
function readEnvProxy(env = process.env) {
  const raw = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || env.ALL_PROXY || env.all_proxy;
  if (!raw?.trim()) return null;
  const noProxy = (env.NO_PROXY || env.no_proxy || "").split(/[,;]/).map((s2) => s2.trim()).filter(Boolean);
  return parseProxyUrl(raw, noProxy, "env");
}
async function readWindowsSystemProxy() {
  return new Promise((resolve) => {
    execFile5(
      "reg",
      ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"],
      { windowsHide: true, timeout: 3e3, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err || !stdout) return resolve(null);
        const enabled = /ProxyEnable\s+REG_DWORD\s+0x([0-9a-f]+)/i.exec(stdout)?.[1];
        if (!enabled || parseInt(enabled, 16) === 0) return resolve(null);
        const server2 = /ProxyServer\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout)?.[1]?.trim();
        if (!server2) return resolve(null);
        const override = /ProxyOverride\s+REG_SZ\s+([^\r\n]+)/i.exec(stdout)?.[1]?.trim() ?? "";
        const bypass = override.split(/[;,]/).map((s2) => s2.trim()).filter(Boolean);
        resolve(parseProxyUrl(server2, bypass, "windows-system"));
      }
    );
  });
}
async function readMacSystemProxy() {
  return new Promise((resolve) => {
    execFile5("scutil", ["--proxy"], { timeout: 3e3, maxBuffer: 1 << 20 }, (err, stdout) => {
      if (err || !stdout) return resolve(null);
      const enabled = /HTTPSEnable\s*:\s*1/.test(stdout);
      if (!enabled) return resolve(null);
      const host = /HTTPSProxy\s*:\s*(\S+)/.exec(stdout)?.[1];
      const port = /HTTPSPort\s*:\s*(\d+)/.exec(stdout)?.[1];
      if (!host || !port) return resolve(null);
      resolve(parseProxyUrl(`http://${host}:${port}`, [], "macos-system"));
    });
  });
}
async function detectProxy(targetHostname) {
  const fromEnv = readEnvProxy();
  if (fromEnv) return shouldBypassProxy(targetHostname, fromEnv.bypass) ? null : fromEnv;
  const now = Date.now();
  if (!cachedSystemProxy || now - cachedSystemProxy.at > PROXY_CACHE_TTL_MS) {
    let found = null;
    if (process.platform === "win32") found = await readWindowsSystemProxy();
    else if (process.platform === "darwin") found = await readMacSystemProxy();
    cachedSystemProxy = { at: now, value: found };
  }
  const sys = cachedSystemProxy.value;
  if (!sys) return null;
  return shouldBypassProxy(targetHostname, sys.bypass) ? null : sys;
}
function buildResponse(status, headers, body, finalUrl) {
  const h = new Headers();
  for (const [k, v] of Object.entries(headers)) {
    if (v === void 0) continue;
    if (Array.isArray(v)) {
      for (const item of v) h.append(k, item);
    } else {
      h.set(k, v);
    }
  }
  const hasBody = status !== 204 && status !== 304 && status !== 205;
  const res = new Response(hasBody ? new Uint8Array(body) : null, { status, headers: h });
  Object.defineProperty(res, "url", { value: finalUrl, configurable: true });
  return res;
}
function openProxyTunnel(proxy, targetHost, targetPort, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Object.assign(new Error("请求已取消"), { name: "AbortError" }));
    let settled = false;
    let tlsSocket;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const headers = { Host: `${targetHost}:${targetPort}` };
    if (proxy.auth) headers["Proxy-Authorization"] = proxy.auth;
    const req = http.request({
      host: proxy.host,
      port: proxy.port,
      method: "CONNECT",
      path: `${targetHost}:${targetPort}`,
      headers
    });
    const onAbort = () => {
      req.destroy();
      tlsSocket?.destroy();
      finish(() => reject(Object.assign(new Error("连接代理超时"), { name: "AbortError" })));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("connect", (res, socket, head2) => {
      if (settled) {
        socket.destroy();
        return;
      }
      if (res.statusCode !== 200) {
        socket.destroy();
        return finish(() => reject(new Error(`代理隧道建立失败（HTTP ${res.statusCode}）`)));
      }
      if (head2?.length) socket.unshift(head2);
      tlsSocket = tls.connect({ socket, servername: targetHost });
      tlsSocket.once("error", (err) => {
        tlsSocket?.destroy();
        finish(() => reject(err));
      });
      tlsSocket.once("secureConnect", () => finish(() => resolve(tlsSocket)));
    });
    req.on("error", (err) => finish(() => reject(err)));
    req.end();
  });
}
async function sendOnce(target, headers, proxy, signal, openTunnel = openProxyTunnel) {
  const isHttps = target.protocol === "https:";
  const port = Number(target.port) || (isHttps ? 443 : 80);
  if (proxy && isHttps) {
    const tlsSocket = await openTunnel(proxy, target.hostname, port, signal);
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: target.hostname,
          port,
          path: target.pathname + target.search,
          method: "GET",
          headers: { Host: target.host, ...headers, Connection: "close" },
          createConnection: () => tlsSocket
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            tlsSocket.destroy();
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
          });
          res.on("error", (err) => {
            tlsSocket.destroy();
            reject(err);
          });
        }
      );
      const onAbort = () => {
        req.destroy();
        tlsSocket.destroy();
        reject(Object.assign(new Error("请求超时"), { name: "AbortError" }));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      req.on("error", (err) => {
        signal?.removeEventListener("abort", onAbort);
        tlsSocket.destroy();
        reject(err);
      });
      req.on("close", () => signal?.removeEventListener("abort", onAbort));
      req.end();
    });
  }
  return new Promise((resolve, reject) => {
    const client2 = isHttps ? https : http;
    const reqOpts = proxy ? {
      host: proxy.host,
      port: proxy.port,
      path: target.toString(),
      method: "GET",
      headers: { ...headers, Host: target.host, ...proxy.auth ? { "Proxy-Authorization": proxy.auth } : {} }
    } : {
      hostname: target.hostname,
      port,
      path: target.pathname + target.search,
      method: "GET",
      headers: { ...headers, Connection: "close" }
    };
    const req = client2.request(reqOpts, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on("error", reject);
    });
    const onAbort = () => {
      req.destroy();
      reject(Object.assign(new Error("请求超时"), { name: "AbortError" }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    });
    req.on("close", () => signal?.removeEventListener("abort", onAbort));
    req.end();
  });
}
function createProxyAwareFetch(logOrOpts) {
  const opts = typeof logOrOpts === "function" ? { log: logOrOpts } : logOrOpts ?? {};
  const log2 = opts.log;
  const resolveProxy = opts.detectProxy ?? detectProxy;
  const openTunnel = opts.openTunnel ?? openProxyTunnel;
  return (async (input, init) => {
    const initialUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const signal = init?.signal ?? void 0;
    const baseHeaders = {};
    if (init?.headers) {
      const h = new Headers(init.headers);
      h.forEach((v, k) => {
        baseHeaders[k] = v;
      });
    }
    let currentUrl = new URL(initialUrl);
    let currentHeaders = { ...baseHeaders };
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const proxy = await resolveProxy(currentUrl.hostname);
      let raw;
      try {
        raw = await sendOnce(currentUrl, currentHeaders, proxy, signal, openTunnel);
      } catch (err) {
        if (proxy && err?.name !== "AbortError") {
          log2?.(`通过代理（${proxy.source}: ${proxy.url}）请求 ${currentUrl.hostname} 失败（${err.message}），尝试直连回退`);
          raw = await sendOnce(currentUrl, currentHeaders, null, signal, openTunnel);
        } else {
          throw err;
        }
      }
      if ([301, 302, 303, 307, 308].includes(raw.status) && raw.headers.location) {
        if (hop === MAX_REDIRECTS) throw new Error("重定向次数过多");
        const nextUrl = new URL(raw.headers.location, currentUrl);
        if (nextUrl.origin !== currentUrl.origin) {
          const filtered = {};
          for (const [k, v] of Object.entries(currentHeaders)) {
            if (!["if-none-match", "if-modified-since", "authorization"].includes(k.toLowerCase())) filtered[k] = v;
          }
          currentHeaders = filtered;
        }
        currentUrl = nextUrl;
        continue;
      }
      return buildResponse(raw.status, raw.headers, raw.body, currentUrl.toString());
    }
    throw new Error("请求未返回有效响应");
  });
}

// src/service/zip.ts
import { mkdir as mkdir5, writeFile as writeFile3 } from "node:fs/promises";
import path11 from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";
var CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 4294967295;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}
function findEocd(buf) {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 101010256) return i;
  }
  throw new Error("安装包格式无效：未找到 ZIP 索引");
}
function safeEntryPath(destDir, entryName) {
  const normalized = entryName.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`安装包包含非法绝对路径：${entryName}`);
  }
  const resolvedRoot = path11.resolve(destDir);
  const resolvedTarget = path11.resolve(resolvedRoot, normalized);
  const rel = path11.relative(resolvedRoot, resolvedTarget);
  if (!rel || rel.startsWith("..") || path11.isAbsolute(rel)) {
    throw new Error(`安装包包含越界路径：${entryName}`);
  }
  return resolvedTarget;
}
function parseZip(archive) {
  const eocd = findEocd(archive);
  const totalEntries = archive.readUInt16LE(eocd + 10);
  const centralSize = archive.readUInt32LE(eocd + 12);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  if (centralOffset + centralSize > eocd) throw new Error("安装包索引损坏");
  const entries = [];
  let cursor = centralOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > archive.length || archive.readUInt32LE(cursor) !== 33639248) {
      throw new Error("安装包目录项损坏");
    }
    const method = archive.readUInt16LE(cursor + 10);
    const expectedCrc = archive.readUInt32LE(cursor + 16);
    const compressedSize = archive.readUInt32LE(cursor + 20);
    const uncompressedSize = archive.readUInt32LE(cursor + 24);
    const nameLen = archive.readUInt16LE(cursor + 28);
    const extraLen = archive.readUInt16LE(cursor + 30);
    const commentLen = archive.readUInt16LE(cursor + 32);
    const localOffset = archive.readUInt32LE(cursor + 42);
    const name = archive.subarray(cursor + 46, cursor + 46 + nameLen).toString("utf8");
    cursor += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    if (localOffset + 30 > archive.length || archive.readUInt32LE(localOffset) !== 67324752) {
      throw new Error(`安装包文件头损坏：${name}`);
    }
    const localNameLen = archive.readUInt16LE(localOffset + 26);
    const localExtraLen = archive.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > archive.length) throw new Error(`安装包文件截断：${name}`);
    const compressed = archive.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = inflateRawSync(compressed);
    else throw new Error(`不支持的压缩方式（${method}）：${name}`);
    if (data.length !== uncompressedSize) throw new Error(`安装包解压长度不匹配：${name}`);
    if (crc32(data) !== expectedCrc) throw new Error(`安装包校验失败（CRC32 不匹配）：${name}`);
    entries.push({ name: name.replace(/\\/g, "/"), data });
  }
  return entries;
}
async function extractZip(archive, destDir) {
  const entries = parseZip(archive);
  await mkdir5(destDir, { recursive: true });
  const extracted = [];
  for (const entry of entries) {
    const target = safeEntryPath(destDir, entry.name);
    await mkdir5(path11.dirname(target), { recursive: true });
    await writeFile3(target, entry.data);
    extracted.push(entry.name);
  }
  return extracted;
}

// src/service/updater.ts
var STORAGE_KEY = "update-state";
var REQUEST_TIMEOUT_MS = 15e3;
var DOWNLOAD_TIMEOUT_MS = 9e4;
var REQUIRED_FILES = ["plugin.json", "mcp_config.json", "dist/board.html", "dist/server.mjs", "dist/daemon.mjs"];
function findAgyExecutable() {
  const explicit = process.env.AGY_TASKS_AGY?.trim();
  if (explicit && existsSync(explicit)) return explicit;
  if (process.platform === "win32") {
    const localBin = path12.join(process.env.LOCALAPPDATA ?? "", "agy", "bin", "agy.exe");
    if (existsSync(localBin)) return localBin;
  }
  return "agy";
}
async function defaultRunPluginCli(args2) {
  const exe = findAgyExecutable();
  return new Promise((resolve) => {
    execFile6(exe, ["plugin", ...args2], { windowsHide: true, timeout: 6e4, maxBuffer: 4 << 20 }, (err, stdout, stderr) => {
      const output = `${stdout ?? ""}
${stderr ?? ""}`.trim();
      if (err) {
        const msg = err.code === "ENOENT" ? "没有找到 agy 命令行程序" : output || err.message;
        return resolve({ ok: false, output: msg });
      }
      resolve({ ok: true, output });
    });
  });
}
async function exists2(file2) {
  try {
    await access2(file2);
    return true;
  } catch {
    return false;
  }
}
async function listRelativeFiles(rootDir, base = "") {
  const full = path12.join(rootDir, base);
  if (!await exists2(full)) return [];
  const items = await readdir4(full, { withFileTypes: true });
  const out = [];
  for (const item of items) {
    const rel = base ? `${base}/${item.name}` : item.name;
    if (item.isDirectory()) out.push(...await listRelativeFiles(rootDir, rel));
    else if (item.isFile()) out.push(rel);
  }
  return out;
}
async function syncPluginDirectory(sourceDir, targetDir) {
  await mkdir6(targetDir, { recursive: true });
  const nextFiles = await listRelativeFiles(sourceDir);
  const keepSet = new Set(nextFiles);
  const existingFiles = await listRelativeFiles(targetDir);
  for (const rel of existingFiles) {
    if (!keepSet.has(rel)) {
      await rm5(path12.join(targetDir, rel), { force: true });
    }
  }
  const ordered = [...nextFiles].sort((a, b) => Number(a === "mcp_config.json") - Number(b === "mcp_config.json"));
  for (const rel of ordered) {
    const dest = path12.join(targetDir, rel);
    await mkdir6(path12.dirname(dest), { recursive: true });
    await cp2(path12.join(sourceDir, rel), dest, { force: true });
  }
}
function describeErrorDetail(err) {
  const e = err;
  const parts = [e?.code, e?.message, e?.cause?.code, e?.cause?.message].filter((v) => typeof v === "string" && v.trim().length > 0);
  return [...new Set(parts)].join(" | ") || String(err);
}
function classifyError(err, fallbackTitle) {
  const e = err;
  const msg = describeErrorDetail(err);
  if (e?.name === "AbortError" || /timeout|timed out|ETIMEDOUT/i.test(msg)) {
    return { title: "连接 GitHub 超时", message: "请检查网络或代理设置后重试。" };
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|EAI_AGAIN|fetch failed|network|socket hang up/i.test(msg)) {
    return { title: "无法连接 GitHub", message: "当前网络无法访问 GitHub Releases，请检查网络或代理后重试。" };
  }
  return { title: fallbackTitle, message: String(e?.message ?? err ?? "").trim() || "请稍后重试。" };
}
function defaultInstallDir() {
  const geminiRoot = process.env.AGY_TASKS_GEMINI || path12.join(os7.homedir(), ".gemini");
  return path12.join(geminiRoot, "config", "plugins", "agy-tasks");
}
var Updater = class {
  deps;
  now;
  fetchImpl;
  updatesDir;
  installDir;
  runPluginCli;
  cache = {};
  state;
  checkingTask;
  installingTask;
  loaded = false;
  /** 初始化更新管理器默认状态 */
  constructor(deps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
    this.fetchImpl = deps.fetchImpl ?? createProxyAwareFetch(deps.log);
    this.updatesDir = path12.join(deps.dataDir, "updates");
    this.installDir = deps.installDir ?? defaultInstallDir();
    this.runPluginCli = deps.runPluginCli ?? defaultRunPluginCli;
    this.state = {
      phase: "idle",
      currentVersion: normalizeVersion(deps.currentVersion) || deps.currentVersion,
      available: false
    };
  }
  /** 读取持久化更新缓存并在存在未安装新版时恢复蓝点提醒 */
  async init() {
    if (this.loaded) return this.status();
    this.loaded = true;
    try {
      const saved = await this.deps.kv.get(STORAGE_KEY);
      if (saved && typeof saved === "object") {
        this.cache = {
          lastCheckedAt: typeof saved.lastCheckedAt === "number" ? saved.lastCheckedAt : void 0,
          lastAttemptAt: typeof saved.lastAttemptAt === "number" ? saved.lastAttemptAt : void 0,
          etag: typeof saved.etag === "string" ? saved.etag : void 0,
          latest: this.sanitizeRelease(saved.latest),
          dismissedVersion: typeof saved.dismissedVersion === "string" ? normalizeVersion(saved.dismissedVersion) || void 0 : void 0
        };
      }
      if (this.cache.latest && isNewerVersion(this.cache.latest.version, this.state.currentVersion)) {
        this.setState({
          phase: "available",
          available: true,
          latest: this.cache.latest,
          lastCheckedAt: this.cache.lastCheckedAt,
          dismissedVersion: this.cache.dismissedVersion
        });
        this.deps.log(`已从本地缓存恢复新版提醒：v${this.cache.latest.version}`);
      } else {
        this.state.lastCheckedAt = this.cache.lastCheckedAt;
        this.state.dismissedVersion = this.cache.dismissedVersion;
      }
    } catch (err) {
      this.deps.log(`读取更新缓存失败：${err.message}`);
    }
    return this.status();
  }
  /** 获取当前更新状态快照并附带实时运行任务数 */
  status() {
    return {
      ...this.state,
      runningCount: Math.max(0, this.deps.runningCount())
    };
  }
  /** 记录用户忽略的更新版本号，使右下角浮卡不再主动弹出同一版本 */
  async dismiss(version) {
    await this.init();
    const target = normalizeVersion(version ?? this.state.latest?.version ?? this.cache.latest?.version ?? "");
    if (!target) return this.status();
    this.cache.dismissedVersion = target;
    await this.persistCache();
    this.deps.log(`用户已忽略版本更新浮卡提醒：v${target}`);
    this.setState({ dismissedVersion: target });
    return this.status();
  }
  /** 判断当前是否到达下一次后台自动检测或失败重试时间 */
  shouldAutoCheck() {
    if (this.state.phase === "updating" || this.state.phase === "checking") return false;
    const now = this.now();
    const lastSuccess = this.cache.lastCheckedAt ?? 0;
    const lastAttempt = this.cache.lastAttemptAt ?? 0;
    if (lastAttempt > lastSuccess) return now - lastAttempt >= UPDATE_RETRY_MS;
    if (!lastSuccess) return true;
    return now - lastSuccess >= UPDATE_INTERVAL_MS;
  }
  /** 按周期触发后台静默检测，未到间隔时直接返回缓存状态 */
  async maybeAutoCheck() {
    await this.init();
    if (!this.shouldAutoCheck()) return this.status();
    return this.check({ force: false, silent: true });
  }
  /** 执行版本更新检测，支持手动强制检测与后台静默检测 */
  async check(opts = {}) {
    await this.init();
    const force = !!opts.force;
    const silent = !!opts.silent;
    if (this.state.phase === "updating") return this.status();
    if (!force && !this.shouldAutoCheck()) return this.status();
    if (this.checkingTask) return this.checkingTask;
    const task = this.runCheck(silent).finally(() => {
      if (this.checkingTask === task) this.checkingTask = void 0;
    });
    this.checkingTask = task;
    return task;
  }
  /** 内部执行远端清单拉取、条件请求判断与版本比较 */
  async runCheck(silent) {
    const prevPhase = this.state.phase;
    const prevAvailable = this.state.available;
    const prevLatest = this.state.latest;
    this.deps.log(`开始检查插件更新（模式：${silent ? "后台静默" : "手动触发"}，当前版本：v${this.state.currentVersion}）`);
    if (!silent) {
      this.setState({ phase: "checking", errorTitle: void 0, errorMessage: void 0 });
    }
    this.cache.lastAttemptAt = this.now();
    try {
      const fetched = await this.fetchLatestRelease();
      const checkedAt = this.now();
      this.cache.lastCheckedAt = checkedAt;
      this.cache.lastAttemptAt = checkedAt;
      if (fetched.etag) this.cache.etag = fetched.etag;
      if (fetched.release) this.cache.latest = fetched.release;
      await this.persistCache();
      const release = fetched.release ?? this.cache.latest;
      const baseVersion = this.state.installedVersion ?? this.state.currentVersion;
      if (release && isNewerVersion(release.version, baseVersion)) {
        this.deps.log(`检测到可用新版本：v${release.version}（当前 v${baseVersion}）`);
        this.setState({
          phase: "available",
          available: true,
          latest: release,
          lastCheckedAt: checkedAt,
          errorTitle: void 0,
          errorMessage: void 0
        });
      } else {
        this.deps.log(`当前已是最新版本：v${baseVersion}`);
        this.setState({
          phase: silent && prevPhase === "idle" ? "idle" : "latest",
          available: false,
          latest: release,
          lastCheckedAt: checkedAt,
          errorTitle: void 0,
          errorMessage: void 0
        });
      }
    } catch (err) {
      await this.persistCache();
      const classified = classifyError(err, "检查更新失败");
      this.deps.log(`检查插件更新失败（${silent ? "静默跳过" : "展示错误"}）：${classified.title} - ${describeErrorDetail(err)}`);
      if (silent) {
        this.setState({
          phase: prevAvailable && prevLatest ? "available" : prevPhase === "checking" ? "idle" : prevPhase,
          available: prevAvailable,
          latest: prevLatest
        });
      } else {
        this.setState({
          phase: "error",
          available: prevAvailable,
          latest: prevLatest,
          errorTitle: classified.title,
          errorMessage: classified.message
        });
      }
    }
    return this.status();
  }
  /** 下载、校验并热升级已安装的 Antigravity 插件目录，失败时自动从备份回滚 */
  async install() {
    await this.init();
    if (this.installingTask) return this.installingTask;
    const task = this.runInstall().finally(() => {
      if (this.installingTask === task) this.installingTask = void 0;
    });
    this.installingTask = task;
    return task;
  }
  /** 内部执行完整的下载、SHA-256 校验、备份与逐文件热替换流程 */
  async runInstall() {
    let release = this.state.latest ?? this.cache.latest;
    if (!release || !isNewerVersion(release.version, this.state.installedVersion ?? this.state.currentVersion)) {
      await this.check({ force: true, silent: false });
      release = this.state.latest;
      if (!release || !isNewerVersion(release.version, this.state.installedVersion ?? this.state.currentVersion)) {
        return this.status();
      }
    }
    if (!isTrustedReleaseUrl(release.downloadUrl, this.deps.repo)) {
      this.deps.log(`拒绝不受信任的安装包下载地址：${release.downloadUrl}`);
      this.setState({
        phase: "error",
        errorTitle: "安装包地址不受信任",
        errorMessage: "仅允许从官方 GitHub Releases 下载更新。"
      });
      return this.status();
    }
    if (!isValidSha256(release.sha256)) {
      this.deps.log(`发行清单缺少有效的 SHA-256 校验值：v${release.version}`);
      this.setState({
        phase: "error",
        errorTitle: "缺少完整性校验信息",
        errorMessage: "该版本的发布清单缺少 SHA-256 校验值，已取消安装。"
      });
      return this.status();
    }
    const stamp = this.now();
    const stageDir = path12.join(this.updatesDir, `stage-${release.version}-${stamp}`);
    const backupDir = path12.join(this.updatesDir, `backup-${stamp}`);
    let backedUp = false;
    this.deps.log(`开始下载并热更新 Agy Tasks：v${release.version}`);
    this.reportProgress("downloading", 5, release);
    try {
      const archive = await this.downloadArchive(release, (pct) => this.reportProgress("downloading", pct, release));
      this.reportProgress("verifying", 70, release);
      const actualSha = createHash2("sha256").update(archive).digest("hex");
      if (actualSha.toLowerCase() !== release.sha256.toLowerCase()) {
        throw new Error(`安装包 SHA-256 校验失败（预期 ${release.sha256.slice(0, 12)}，实际 ${actualSha.slice(0, 12)}）`);
      }
      this.reportProgress("verifying", 80, release);
      this.reportProgress("installing", 85, release);
      await rm5(stageDir, { recursive: true, force: true });
      await extractZip(archive, stageDir);
      await this.validateExtractedPlugin(stageDir, release.version);
      const alreadyInstalled = await exists2(path12.join(this.installDir, "plugin.json"));
      if (alreadyInstalled) {
        await rm5(backupDir, { recursive: true, force: true });
        await mkdir6(path12.dirname(backupDir), { recursive: true });
        await cp2(this.installDir, backupDir, { recursive: true });
        backedUp = true;
        this.reportProgress("installing", 92, release);
        await syncPluginDirectory(stageDir, this.installDir);
      } else {
        this.reportProgress("installing", 92, release);
        const installed = await this.runPluginCli(["install", stageDir]);
        if (!installed.ok) {
          await syncPluginDirectory(stageDir, this.installDir);
        }
      }
      await rm5(stageDir, { recursive: true, force: true }).catch(() => {
      });
      await rm5(backupDir, { recursive: true, force: true }).catch(() => {
      });
      const running = this.deps.runningCount();
      this.deps.log(`Agy Tasks 已成功热更新至 v${release.version}（当前运行任务数：${running}）`);
      this.setState({
        phase: "done",
        available: false,
        installedVersion: release.version,
        latest: release,
        deferred: running > 0,
        stage: void 0,
        progress: 100,
        errorTitle: void 0,
        errorMessage: void 0
      });
      return this.status();
    } catch (err) {
      await rm5(stageDir, { recursive: true, force: true }).catch(() => {
      });
      if (backedUp && await exists2(backupDir)) {
        await syncPluginDirectory(backupDir, this.installDir).catch((re) => this.deps.log(`回滚原插件目录失败：${re.message}`));
        await rm5(backupDir, { recursive: true, force: true }).catch(() => {
        });
      }
      const classified = classifyError(err, "更新安装失败");
      this.deps.log(`热更新 v${release.version} 失败（已回滚并保留原版本）：${classified.message}`);
      this.setState({
        phase: "error",
        available: true,
        latest: release,
        stage: void 0,
        progress: void 0,
        errorTitle: classified.title,
        errorMessage: `${classified.message} 原版本已保留，可重试安装。`
      });
      return this.status();
    }
  }
  /** 推送安装子阶段与进度百分比 */
  reportProgress(stage, progress, latest) {
    this.setState({
      phase: "updating",
      available: true,
      latest,
      stage,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      errorTitle: void 0,
      errorMessage: void 0
    });
  }
  /** 校验解压后的插件目录完整性与版本号一致性 */
  async validateExtractedPlugin(dir2, expectedVersion) {
    for (const rel of REQUIRED_FILES) {
      if (!await exists2(path12.join(dir2, rel))) {
        throw new Error(`安装包内容不完整，缺少 ${rel}`);
      }
    }
    const manifest = JSON.parse(await readFile6(path12.join(dir2, "plugin.json"), "utf8"));
    if (manifest.name !== "agy-tasks") throw new Error("安装包插件名称不匹配");
    if (normalizeVersion(manifest.version ?? "") !== normalizeVersion(expectedVersion)) {
      throw new Error(`安装包内版本号（${manifest.version ?? "未知"}）与目标版本（${expectedVersion}）不一致`);
    }
  }
  /** 优先通过 GitHub Latest Download 获取 update.json，不存在时降级解析 Releases API */
  async fetchLatestRelease() {
    const manifestUrl = `https://github.com/${this.deps.repo}/releases/latest/download/update.json`;
    const headers = { Accept: "application/json", "User-Agent": `agy-tasks/${this.state.currentVersion}` };
    if (this.cache.etag) headers["If-None-Match"] = this.cache.etag;
    const res = await this.fetchWithTimeout(manifestUrl, { headers, redirect: "follow" }, REQUEST_TIMEOUT_MS);
    if (res.status === 304) {
      this.deps.log("更新清单未变化（HTTP 304），复用本地缓存");
      return { etag: res.headers.get("etag") ?? this.cache.etag };
    }
    if (res.ok) {
      const json = await res.json();
      const release = this.sanitizeRelease(json);
      if (!release) throw new Error("更新清单格式无效，缺少版本号或校验值");
      return { release, etag: res.headers.get("etag") ?? void 0 };
    }
    if (res.status !== 404) throw new Error(`获取更新清单失败（HTTP ${res.status}）`);
    return this.fetchFromReleasesApi();
  }
  /** 降级从 GitHub Releases API 解析最新版本与 SHA256SUMS 附件 */
  async fetchFromReleasesApi() {
    const apiUrl = `https://api.github.com/repos/${this.deps.repo}/releases/latest`;
    const res = await this.fetchWithTimeout(
      apiUrl,
      { headers: { Accept: "application/vnd.github+json", "User-Agent": `agy-tasks/${this.state.currentVersion}` }, redirect: "follow" },
      REQUEST_TIMEOUT_MS
    );
    if (res.status === 404) return { release: void 0 };
    if (!res.ok) throw new Error(`请求 GitHub Releases 失败（HTTP ${res.status}）`);
    const data = await res.json();
    const version = normalizeVersion(data.tag_name ?? "");
    if (!version) return { release: void 0 };
    const assets = Array.isArray(data.assets) ? data.assets : [];
    const zipAsset = assets.find((a) => a.name.toLowerCase().endsWith(".zip"));
    if (!zipAsset) return { release: void 0 };
    const sumAsset = assets.find((a) => a.name === "SHA256SUMS");
    let sha256 = "";
    if (sumAsset && isTrustedReleaseUrl(sumAsset.browser_download_url, this.deps.repo)) {
      const sumRes = await this.fetchWithTimeout(sumAsset.browser_download_url, { redirect: "follow" }, REQUEST_TIMEOUT_MS);
      if (sumRes.ok) sha256 = parseSha256Sums(await sumRes.text(), zipAsset.name);
    }
    const release = this.sanitizeRelease({
      version,
      assetName: zipAsset.name,
      downloadUrl: zipAsset.browser_download_url,
      sha256,
      size: zipAsset.size,
      releaseUrl: data.html_url || `https://github.com/${this.deps.repo}/releases/tag/v${version}`,
      notes: data.body ?? "",
      publishedAt: data.published_at
    });
    return { release, etag: res.headers.get("etag") ?? void 0 };
  }
  /** 流式下载安装包并按进度回报百分比（5% 到 65%） */
  async downloadArchive(release, onProgress) {
    const res = await this.fetchWithTimeout(
      release.downloadUrl,
      { headers: { "User-Agent": `agy-tasks/${this.state.currentVersion}` }, redirect: "follow" },
      DOWNLOAD_TIMEOUT_MS
    );
    if (!res.ok) throw new Error(`下载安装包失败（HTTP ${res.status}）`);
    if (res.url && !isTrustedReleaseUrl(res.url, this.deps.repo)) {
      throw new Error("下载跳转到了不受信任的域名");
    }
    const total = Number(res.headers.get("content-length")) || release.size || 0;
    if (!res.body) {
      const buf = Buffer.from(await res.arrayBuffer());
      onProgress(65);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks = [];
    let received = 0;
    let lastPct = 5;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      chunks.push(value);
      received += value.byteLength;
      if (total > 0) {
        const pct = Math.min(64, 5 + Math.floor(received / total * 60));
        if (pct >= lastPct + 3) {
          lastPct = pct;
          onProgress(pct);
        }
      }
    }
    onProgress(65);
    return Buffer.concat(chunks);
  }
  /** 带超时控制的 HTTP 请求封装 */
  async fetchWithTimeout(url, init, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      return await this.fetchImpl(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }
  /** 校验并归一化远端版本清单字段 */
  sanitizeRelease(raw) {
    if (!raw || typeof raw !== "object") return void 0;
    const r = raw;
    const version = normalizeVersion(String(r.version ?? ""));
    const downloadUrl = String(r.downloadUrl ?? "").trim();
    if (!version || !downloadUrl || !isTrustedReleaseUrl(downloadUrl, this.deps.repo)) return void 0;
    const assetName = String(r.assetName ?? "").trim() || `agy-tasks-v${version}.zip`;
    const sha256 = String(r.sha256 ?? "").trim().toLowerCase();
    const size2 = Number(r.size) || 0;
    const releaseUrl = String(r.releaseUrl ?? "").trim() || `https://github.com/${this.deps.repo}/releases/tag/v${version}`;
    const notes = summarizeReleaseNotes(String(r.notes ?? ""));
    return {
      version,
      assetName,
      downloadUrl,
      sha256,
      size: size2,
      releaseUrl,
      notes,
      ...typeof r.publishedAt === "string" ? { publishedAt: r.publishedAt } : {},
      ...typeof r.minHostVersion === "string" ? { minHostVersion: r.minHostVersion } : {}
    };
  }
  /** 将更新状态缓存写入持久化存储 */
  async persistCache() {
    try {
      await this.deps.kv.set(STORAGE_KEY, this.cache);
    } catch (err) {
      this.deps.log(`保存更新缓存失败：${err.message}`);
    }
  }
  /** 合并状态字段并实时向前端广播最新状态 */
  setState(patch) {
    this.state = { ...this.state, ...patch };
    this.deps.post("update", this.status());
  }
};

// src/service/web.ts
import { createHmac, randomBytes as randomBytes2, timingSafeEqual } from "node:crypto";
import { readFile as readFile7 } from "node:fs/promises";
import { createServer as createServer2 } from "node:http";
var PORT = Number(process.env.AGY_TASKS_PORT) || 4717;
var TRIES = 10;
var TICKET_FOR = 2 * 6e4;
var MAX_BODY = 4 << 20;
var NAME2 = "agy-tasks";
var Web = class {
  /** 最近一次被使用的时间 */
  usedAt = 0;
  o;
  server;
  port = 0;
  /** 写在地址里的一次性口令，换成 Cookie 后立刻作废 */
  tickets = /* @__PURE__ */ new Map();
  pass;
  constructor(o) {
    this.o = o;
    this.pass = createHmac("sha256", o.key).update("web").digest("hex");
  }
  get address() {
    return `http://127.0.0.1:${this.port}/`;
  }
  async url() {
    this.server ??= this.listen();
    await this.server.catch((e) => {
      this.server = void 0;
      throw e;
    });
    this.usedAt = Date.now();
    for (const [k, at] of this.tickets) if (Date.now() - at > TICKET_FOR) this.tickets.delete(k);
    const ticket = randomBytes2(18).toString("base64url");
    this.tickets.set(ticket, Date.now());
    return `${this.address}?t=${ticket}`;
  }
  close() {
    void this.server?.then((s2) => {
      s2.close();
      s2.closeAllConnections();
    }, () => {
    });
  }
  async listen() {
    for (let i = 0; ; i++) {
      const s2 = createServer2((q, r) => void this.serve(q, r).catch((e) => (this.o.log("网页请求失败：" + e.message), r.headersSent ? r.end() : r.writeHead(500).end())));
      const error = await new Promise((ok) => s2.once("error", ok).listen(PORT + i, "127.0.0.1", () => ok(null)));
      if (!error) {
        this.port = PORT + i;
        return s2;
      }
      if (!["EADDRINUSE", "EACCES"].includes(error.code ?? "") || i >= TRIES) throw new Error("网页没有启动成功：" + error.message);
    }
  }
  same(given) {
    const a = Buffer.from(given ?? "");
    const b = Buffer.from(this.pass);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  async serve(q, r) {
    const host = `127.0.0.1:${this.port}`;
    r.setHeader("Cache-Control", "no-store");
    r.setHeader("X-Content-Type-Options", "nosniff");
    r.setHeader("Referrer-Policy", "no-referrer");
    if (q.headers.host !== host) return void r.writeHead(403).end();
    const url = new URL(q.url ?? "/", this.address);
    const cookie = new RegExp(`(?:^|;\\s*)${NAME2}=([0-9a-f]+)`).exec(q.headers.cookie ?? "")?.[1];
    if (q.method === "GET" && url.pathname === "/") {
      const ticket = url.searchParams.get("t");
      const at = ticket ? this.tickets.get(ticket) : void 0;
      if (ticket && at) {
        this.tickets.delete(ticket);
        if (Date.now() - at < TICKET_FOR) return void r.writeHead(302, { Location: "/", "Set-Cookie": `${NAME2}=${this.pass}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000` }).end();
      }
      if (ticket) return void r.writeHead(302, { Location: "/" }).end();
      r.setHeader("Content-Type", "text/html; charset=utf-8");
      if (!this.same(cookie)) return void r.writeHead(403).end(note("请在 agy 里运行 /agy-tasks 打开任务看板。"));
      this.usedAt = Date.now();
      r.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
      return void r.writeHead(200).end(await readFile7(this.o.page));
    }
    if (q.method !== "POST" || url.pathname !== "/call") return void r.writeHead(404).end();
    if (q.headers.origin !== `http://${host}` || !String(q.headers["content-type"]).startsWith("application/json") || !this.same(cookie)) return void r.writeHead(403).end();
    this.usedAt = Date.now();
    const parts = [];
    let size2 = 0;
    for await (const d of q) {
      size2 += d.length;
      if (size2 > MAX_BODY) return void r.writeHead(413).end();
      parts.push(d);
    }
    let out;
    try {
      const m = JSON.parse(Buffer.concat(parts).toString("utf8"));
      out = { value: await this.o.call(String(m.method), m.params ?? {}) ?? null };
    } catch (e) {
      const { message, code: code2 } = e;
      out = { error: { message, code: code2 } };
    }
    r.writeHead(200, { "Content-Type": "application/json; charset=utf-8" }).end(JSON.stringify(out));
  }
};
var note = (text) => `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>任务看板</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.7 system-ui,'Microsoft YaHei UI',sans-serif;color:#555;background:#fafafa"><p>${text}</p></body></html>`;

// src/service/wire.ts
function lines(s2, fn) {
  let buf = "";
  s2.setEncoding("utf8");
  s2.on("data", (d) => {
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

// src/service/daemon.ts
var IDLE2 = 3e4;
var buildId = (() => {
  try {
    return createHash3("sha256").update(readFileSync(process.argv[1] ?? "")).digest("hex").slice(0, 8);
  } catch {
    return void 0;
  }
})();
var WEB_IDLE = 15e4;
var args = process.argv.slice(2);
var stay = args.includes("--stay");
var dir = args.find((a) => !a.startsWith("--")) || dataDir();
var logFile = path13.join(dir, "daemon.log");
var log = (m) => void appendFile(logFile, `${(/* @__PURE__ */ new Date()).toISOString()} ${m.replace(/\s+/g, " ").slice(0, 500)}
`).catch(() => {
});
process.on("uncaughtException", (e) => log("异常：" + (e.stack ?? e.message)));
process.on("unhandledRejection", (e) => log("异常：" + (e?.stack ?? String(e))));
await mkdir7(dir, { recursive: true });
if ((await stat7(logFile).catch(() => null))?.size > 1 << 20) await rm6(logFile, { force: true });
var token = Buffer.from(await secret(dir));
var kv = fileKV(path13.join(dir, "data"));
var feed = new Feed();
var store = new Store(kv, log);
var client = new ClientTalks({ gemini: geminiDir, log });
var s = new Service({ store, connect, dir, log, client, post: (event, payload) => feed.push(event, payload) });
var updater = new Updater({
  currentVersion: "1.5.0",
  repo: "dadadedahuamao/agy-tasks",
  dataDir: dir,
  kv,
  runningCount: () => s.running,
  post: (event, payload) => feed.push(event, payload),
  log
});
var saving;
var api = makeApi(s, feed, (ui) => {
  clearTimeout(saving);
  saving = setTimeout(() => void kv.set("ui", ui).catch((e) => log("保存界面状态失败：" + e.message)), 500);
}, updater);
var sockets = /* @__PURE__ */ new Set();
var polled = 0;
var web = new Web({
  key: token.toString(),
  page: path13.join(path13.dirname(process.argv[1]), "board.html"),
  log,
  call: async (method, params) => {
    if (method === "events") polled = Date.now();
    await ready;
    return api(method, params);
  }
});
var openWeb = async (quiet) => {
  const url = await web.url();
  if (!quiet) await launch(url);
  return { url: web.address, opened: !quiet, link: quiet ? url : void 0 };
};
var burstTimers = /* @__PURE__ */ new Set();
var idleAt = Date.now();
var leaving = false;
var quit = async () => {
  if (leaving) return;
  leaving = true;
  for (const t of burstTimers) clearTimeout(t);
  burstTimers.clear();
  server.close();
  web.close();
  await s.dispose().catch(() => {
  });
  process.exit(0);
};
var scheduleReleaseBurst = () => {
  for (const t of burstTimers) clearTimeout(t);
  burstTimers.clear();
  for (const delay of [250, 1200, 3e3]) {
    const timer = setTimeout(() => {
      burstTimers.delete(timer);
      if (leaving || !s.hasPendingSync) return;
      void ready.then(() => s.retryTalkArchives(true)).catch((e) => log("释放锁抢占同步会话异常：" + e.message));
    }, delay);
    timer.unref?.();
    burstTimers.add(timer);
  }
};
var ready = Promise.resolve();
var server = createServer3((socket) => {
  let known = false;
  const send = (o) => void (!socket.destroyed && socket.write(JSON.stringify(o) + "\n"));
  socket.on("error", () => {
  });
  socket.on("close", () => {
    sockets.delete(socket);
    if (!leaving && sockets.size === 0 && s.hasPendingSync) scheduleReleaseBurst();
  });
  lines(socket, async (m) => {
    if (!known) {
      const given = Buffer.from(String(m.hello?.token ?? ""));
      if (given.length !== token.length || !timingSafeEqual2(given, token)) return void socket.destroy();
      known = true;
      sockets.add(socket);
      return send({ hello: { version: "1.5.0", build: buildId, busy: s.running > 0 } });
    }
    if (m.method === "quit") {
      if (s.running) return send({ id: m.id, error: { message: "正在执行任务", code: "conflict" } });
      send({ id: m.id, result: null });
      return void quit();
    }
    if (m.method === "events") polled = Date.now();
    try {
      await ready;
      if (m.method === "client.hello") {
        if (m.params?.token) s.hello(m.params);
        return send({ id: m.id, result: { on: client.on, page: client.page, before: !!store.client?.page } });
      }
      send({ id: m.id, result: (m.method === "web.open" ? await openWeb(!!m.params?.quiet) : await api(m.method, m.params)) ?? null });
    } catch (e) {
      const { code: code2, message } = e;
      if (!code2) log(`${m.method} 失败：${message}`);
      send({ id: m.id, error: { message, code: code2 ?? "action_failed" } });
    }
  });
});
server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    if (stay) console.log("看板的后台已经在运行。请先关闭 agy，约半分钟后再启动。");
    process.exit(0);
  }
  log("无法启动：" + e.message);
  process.exit(1);
});
var address = socketPath(dir);
if (process.platform !== "win32") {
  const { connect: dial } = await import("node:net");
  const live = await new Promise((ok) => dial(address).on("connect", () => ok(true)).on("error", () => ok(false)));
  if (live) process.exit(0);
  await rm6(address, { force: true });
}
server.listen(address, () => {
  log(`启动 ${"1.5.0"}，进程 ${process.pid}`);
  if (stay) {
    console.log("看板的后台已启动。关闭 agy 后任务会继续执行，按 Ctrl + C 停止。");
    void openWeb(args.includes("--quiet")).then((o) => console.log("网页地址：" + (o.link ?? o.url)), (e) => console.log(e.message));
  }
  ready = (async () => {
    s.ui = await kv.get("ui").catch(() => null) ?? {};
    await s.init(args.includes("--resume"));
    s.retryTalkArchives(true);
    await updater.init();
  })();
  const initCheck = setTimeout(() => void ready.then(() => updater.maybeAutoCheck()).catch((e) => log("首次检测更新异常：" + e.message)), UPDATE_INITIAL_DELAY_MS);
  initCheck.unref?.();
});
for (const sig2 of ["SIGINT", "SIGTERM"]) process.on(sig2, () => void quit());
setInterval(() => {
  if (Date.now() - polled < 15e3 || tick % 8 === 0) void ready.then(() => s.follow()).catch((e) => log("读取客户端会话异常：" + e.message));
  if (!leaving && s.hasPendingSync) void ready.then(() => s.retryTalkArchives()).catch((e) => log("快速重试会话归档异常：" + e.message));
}, 2e3);
var tick = 0;
setInterval(() => {
  tick++;
  if (Date.now() - polled < 15e3 || sockets.size && tick % 8 === 0) void s.look();
  if (tick % 75 === 0) {
    void ready.then(() => updater.maybeAutoCheck()).catch((e) => log("定时检测更新异常：" + e.message));
  }
  if (tick % 900 === 0) {
    s.sweep();
    void s.cleanImages();
  }
  if (store.lastError) {
    store.retry();
    if (tick % 15 === 0) feed.push("notice", `任务没有保存成功：${store.lastError}`);
  }
  if (stay || sockets.size || s.running || s.hasActiveSync() || Date.now() - web.usedAt < WEB_IDLE) idleAt = Date.now();
  else if (Date.now() - idleAt > IDLE2) void quit();
}, 4e3);
