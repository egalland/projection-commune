import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

const site = "https://projection-commune.emmanuel-galland117.chatgpt.site";
const loopback = "127.0.0.1";
const port = 48971;
const segmentSeconds = 4;
const key = randomBytes(12).toString("hex");
const files = new Map();
const segments = new Map();
const inflight = new Map();
const vlc = [
  process.env.PROJECTION_VLC,
  join(process.env.ProgramFiles || "C:/Program Files", "VideoLAN/VLC/vlc.exe"),
  join(process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)", "VideoLAN/VLC/vlc.exe"),
].find((path) => path && isAbsolute(path) && existsSync(path));
const ffmpeg = process.env.PROJECTION_FFMPEG || "ffmpeg";
const ffprobe = process.env.PROJECTION_FFPROBE || "ffprobe";
const vlcPort = randomInt(49152, 65536);
const vlcPassword = randomBytes(24).toString("hex");
const vlcAuth = "Basic " + Buffer.from(":" + vlcPassword).toString("base64");
let vlcProcess;
let vlcFile;
let vlcRevision;
let vlcSeekAt = 0;
let vlcAudio;
let vlcSubtitle;
let picking = false;
let synchronizing = Promise.resolve();

function run(executable, args, { max = 4 * 1024 ** 2, milliseconds = 25_000, visible = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: !visible, stdio: ["ignore", "pipe", "pipe"] });
    const output = [];
    let length = 0;
    let stderr = "";
    const timer = setTimeout(() => { child.kill(); reject(new Error("Le processus local a dépassé le délai.")); }, milliseconds);
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.stdout.on("data", (chunk) => {
      length += chunk.length;
      if (length > max) { child.kill(); reject(new Error("Le segment vidéo dépasse la taille permise.")); }
      else output.push(chunk);
    });
    child.stderr.on("data", (chunk) => { if (stderr.length < 2000) stderr += chunk.toString(); });
    child.once("close", (status) => {
      clearTimeout(timer);
      if (status === 0) resolve(Buffer.concat(output, length));
      else reject(new Error(stderr.trim() || "Le fichier ne peut pas être traité sur ce PC."));
    });
  });
}

const languages = { fra: "Français", fre: "Français", fr: "Français", eng: "Anglais", en: "Anglais",
  spa: "Espagnol", es: "Espagnol", deu: "Allemand", ger: "Allemand", de: "Allemand",
  ita: "Italien", it: "Italien", jpn: "Japonais", ja: "Japonais", por: "Portugais", pt: "Portugais" };

function stem(path) { return basename(path, extname(path)); }

function matchesMovie(video, subtitle) {
  const name = stem(video).toLowerCase();
  const caption = stem(subtitle).toLowerCase();
  return caption === name || [".", " ", "_", "-"].some((separator) => caption.startsWith(name + separator));
}

function decodeSubtitle(data) {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder("utf-16be").decode(data);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(data); }
  catch { return new TextDecoder("windows-1252").decode(data); }
}

export function srtToVtt(data) {
  const text = decodeSubtitle(data).replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "").trim();
  const stamp = "(\\d{1,3}:[0-5]\\d:[0-5]\\d[,.]\\d{3})";
  const timing = new RegExp("^" + stamp + "\\s*-->\\s*" + stamp + "(?:\\s+.*)?$");
  const time = (value) => value.padStart(12, "0").replace(",", ".");
  const ms = (value) => {
    const [hours, minutes, seconds] = value.replace(",", ".").split(":").map(Number);
    return (hours * 60 + minutes) * 60 + seconds;
  };
  const cues = text.split(/\n[ \t]*\n+/).flatMap((chunk) => {
    const lines = chunk.split("\n");
    const timingLine = /^\d+\s*$/.test(lines[0]) ? 1 : 0;
    const match = timing.exec(lines[timingLine]?.trim() || "");
    if (!match || ms(match[2]) <= ms(match[1])) return [];
    const caption = lines.slice(timingLine + 1).join("\n").trim().replace(/-->/g, "→");
    return caption ? [{ start: ms(match[1]), text: time(match[1]) + " --> " + time(match[2]) + "\n" + caption }] : [];
  }).sort((a, b) => a.start - b.start);
  if (!cues.length) throw new Error("Ce fichier SRT ne contient aucun sous-titre lisible.");
  return "WEBVTT\n\n" + cues.map((cue) => cue.text).join("\n\n") + "\n";
}

async function findSubtitles(video, selected) {
  const folder = dirname(video);
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const nearby = entries.filter((entry) => entry.isFile() && extname(entry.name).toLowerCase() === ".srt" &&
    matchesMovie(video, entry.name)).map((entry) => join(folder, entry.name)).sort();
  const unique = [...new Set([...selected, ...nearby])];
  const captions = [];
  for (const path of unique.slice(0, 20)) {
    try {
      if ((await stat(path)).size > 1024 ** 2) continue;
      const vtt = srtToVtt(await readFile(path));
      const suffix = matchesMovie(video, path) ? stem(path).slice(stem(video).length).replace(/^[ ._-]+/, "") : "";
      const label = suffix ? languages[suffix.toLowerCase()] ?? suffix : basename(path);
      if (Buffer.byteLength(vtt) <= 1024 ** 2) captions.push({ path, label: label.slice(0, 80), vtt });
    } catch { /* An unreadable sidecar does not prevent the movie from opening. */ }
  }
  return captions;
}

export async function inspectVideo(path, selectedSubtitles = []) {
  const size = (await stat(path)).size;
  if (!size) throw new Error("Le fichier est vide.");
  const output = await run(ffprobe, ["-v", "error", "-show_entries",
    "format=duration:stream=index,codec_type,codec_name,channels:stream_disposition=default:stream_tags=language,title", "-of", "json", path]);
  const data = JSON.parse(output.toString());
  const duration = Number(data.format?.duration);
  if (!Number.isFinite(duration) || duration <= 0 || !data.streams?.some((stream) => stream.codec_type === "video")) {
    throw new Error("Ce fichier ne contient pas une piste vidéo lisible.");
  }
  const audioTracks = data.streams.filter((stream) => stream.codec_type === "audio").map((stream, id) => {
    const language = stream.tags?.language;
    const name = stream.tags?.title || (language && language !== "und" ? languages[language] ?? language : "Piste " + (id + 1));
    const details = [stream.codec_name?.toUpperCase(), stream.channels > 2 ? stream.channels + " canaux" : null].filter(Boolean).join(" · ");
    return { id, stream: stream.index, label: (name + (details ? " · " + details : "")).slice(0, 80), default: stream.disposition?.default === 1 };
  });
  const captions = await findSubtitles(path, selectedSubtitles);
  return { id: randomBytes(16).toString("hex"), name: basename(path).slice(0, 150), duration, size,
    audio: audioTracks.length > 0, audioTracks, subtitles: captions.map(({ label }) => label), captions, path };
}

async function pickFiles() {
  if (picking) throw new Error("La fenêtre de sélection est déjà ouverte.");
  picking = true;
  try {
    const powershell = [
      "Add-Type -AssemblyName System.Windows.Forms",
      "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
      "$owner = New-Object System.Windows.Forms.Form",
      "$owner.TopMost = $true; $owner.Opacity = 0; $owner.ShowInTaskbar = $false; $owner.Show()",
      "$picker = New-Object System.Windows.Forms.OpenFileDialog",
      "$picker.Title = 'Choisir les vidéos à partager'",
      "$picker.Multiselect = $true",
      "$picker.Filter = 'Vidéos et sous-titres SRT|*.mkv;*.mp4;*.m4v;*.webm;*.avi;*.mov;*.ts;*.m2ts;*.mpg;*.mpeg;*.wmv;*.srt|Tous les fichiers|*.*'",
      "if ($picker.ShowDialog($owner) -eq 'OK') { ConvertTo-Json -Compress -InputObject @($picker.FileNames) }",
    ].join(";\n");
    const result = await run("powershell.exe", ["-NoProfile", "-STA", "-EncodedCommand", Buffer.from(powershell, "utf16le").toString("base64")],
      { visible: true, milliseconds: 300_000 });
    const picked = result.length ? JSON.parse(result.toString().trim()) : [];
    const videos = picked.filter((path) => extname(path).toLowerCase() !== ".srt");
    const subtitles = picked.filter((path) => extname(path).toLowerCase() === ".srt");
    const selected = [];
    const rejected = [];
    for (const path of videos.slice(0, 20)) {
      try {
        const sidecars = videos.length === 1 ? subtitles : subtitles.filter((subtitle) => matchesMovie(path, subtitle));
        const film = await inspectVideo(path, sidecars);
        files.set(film.id, film);
        const { path: _local, captions: _captions, ...publicFilm } = film;
        selected.push({ ...publicFilm, audioTracks: film.audioTracks.map(({ id, label, default: preferred }) => ({ id, label, default: preferred })) });
      } catch {
        rejected.push(basename(path));
      }
    }
    if (!videos.length) rejected.push(...subtitles.map((path) => basename(path)));
    return { selected, rejected };
  } finally { picking = false; }
}

function getFile(id) {
  const film = typeof id === "string" && files.get(id);
  if (!film) throw new Error("Choisis ce fichier dans l’assistant VLC.");
  return film;
}

function selectAudio(film, id) {
  if (!film.audioTracks.length) return undefined;
  if (id === undefined) return (film.audioTracks.find((track) => track.default) ?? film.audioTracks[0]).id;
  if (!film.audioTracks.some((track) => track.id === id)) throw new Error("Cette piste audio est indisponible.");
  return id;
}

export function encodeSegment(film, number, audioId) {
  const start = number * segmentSeconds;
  const length = Math.min(segmentSeconds, film.duration - start);
  const filters = "scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24:start_time=0";
  const audio = selectAudio(film, audioId);
  return run(ffmpeg, ["-hide_banner", "-loglevel", "error", "-nostdin", "-ss", String(start), "-i", film.path,
    "-t", String(length), "-map", "0:V:0", ...(audio === undefined ? [] : ["-map", "0:a:" + audio,
      "-af", "aresample=48000:async=1:first_pts=0,apad"]), "-vf", filters, "-threads", "3",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-profile:v", "baseline", "-level:v", "3.1",
    "-g", "96", "-b:v", "1300k", "-maxrate", "1600k", "-bufsize", "2400k",
    "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-ar", "48000",
    "-use_editlist", "0", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "-f", "mp4", "pipe:1"],
    { max: 3 * 1024 ** 2, milliseconds: 45_000 });
}

async function segment(film, number, audio) {
  if (!Number.isSafeInteger(number) || number < 0 || number * segmentSeconds >= film.duration) throw new Error("Position vidéo invalide.");
  const track = selectAudio(film, audio);
  const id = film.id + "/" + number + "/" + track;
  if (segments.has(id)) return segments.get(id);
  if (inflight.has(id)) return inflight.get(id);
  while (inflight.size >= 3 && !inflight.has(id)) await Promise.race(inflight.values()).catch(() => {});
  if (segments.has(id)) return segments.get(id);
  if (inflight.has(id)) return inflight.get(id);
  const pending = encodeSegment(film, number, track).then((content) => {
    segments.set(id, content);
    if (segments.size > 18) segments.delete(segments.keys().next().value);
    return content;
  }).finally(() => inflight.delete(id));
  inflight.set(id, pending);
  return pending;
}

async function vlcCommand(command, value) {
  const query = new URLSearchParams();
  if (command) query.set("command", command);
  if (value !== undefined) query.set(command === "in_play" ? "input" : "val", value);
  const response = await fetch("http://" + loopback + ":" + vlcPort + "/requests/status.json?" + query,
    { headers: { Authorization: vlcAuth }, signal: AbortSignal.timeout(1200) });
  if (!response.ok) throw new Error("Le lecteur VLC ne répond pas.");
  return response.json();
}

async function syncVlc(film, state) {
  if (!vlc) throw new Error("VLC est introuvable sur ce PC.");
  let changedFile = vlcFile !== film.id;
  if (!vlcProcess) {
    const child = spawn(vlc, ["--no-one-instance", "--extraintf", "http", "--http-host", loopback,
      "--http-port", String(vlcPort), "--http-password", vlcPassword, "--start-paused", "--no-video-title-show", film.path],
      { windowsHide: false, stdio: "ignore" });
    vlcProcess = child;
    vlcFile = film.id;
    vlcAudio = undefined; vlcSubtitle = undefined;
    changedFile = false;
    child.on("error", (error) => {
      if (vlcProcess === child) { vlcProcess = undefined; vlcFile = undefined; }
      console.error("Ouverture de VLC :", error.message);
    });
    child.on("exit", () => { if (vlcProcess === child) { vlcProcess = undefined; vlcFile = undefined; } });
    for (let attempt = 0; attempt < 20; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (await vlcCommand().catch(() => null)) break;
    }
  }
  if (changedFile) {
    await vlcCommand("pl_empty");
    await vlcCommand("in_play", pathToFileURL(film.path).href);
    vlcFile = film.id;
    vlcAudio = undefined; vlcSubtitle = undefined;
  }
  const status = await vlcCommand();
  const elapsed = Math.min(1.5, (Date.now() - state.receivedAt) / 1000);
  const target = Math.min(film.duration, state.position + (state.playing ? state.rate * elapsed : 0));
  const changed = changedFile || state.revision !== vlcRevision;
  if (!state.playing && status.state === "playing") await vlcCommand("pl_forcepause");
  if (Math.abs(Number(status.rate) - state.rate) > 0.02) await vlcCommand("rate", String(state.rate));
  if (status.length > 0 && state.audio !== undefined && state.audio !== vlcAudio) {
    const track = film.audioTracks.find(({ id }) => id === state.audio);
    if (track) {
      const vlcStreams = Object.entries(status.information?.category || {}).flatMap(([name, info]) => {
        const index = /^Stream (\d+)$/.exec(name);
        return index && String(info.Type).toLowerCase() === "audio" ? [Number(index[1])] : [];
      }).sort((a, b) => a - b);
      await vlcCommand("audio_track", String(vlcStreams[track.id] ?? track.stream));
      vlcAudio = state.audio;
    }
  }
  if (status.length > 0 && state.subtitle !== undefined && state.subtitle !== vlcSubtitle) {
    if (state.subtitle === -1) await vlcCommand("subtitle_track", "-1");
    else if (film.captions[state.subtitle]) await vlcCommand("addsubtitle", pathToFileURL(film.captions[state.subtitle].path).href);
    vlcSubtitle = state.subtitle;
  }
  const time = Number(status.position) * Number(status.length);
  if (status.length > 0 && Math.abs(time - target) > (changed ? 0.18 : 0.6) && (changed || Date.now() - vlcSeekAt > 1400)) {
    await vlcCommand("seek", (100 * target / film.duration).toFixed(5) + "%");
    vlcSeekAt = Date.now();
  }
  if (state.playing && status.state !== "playing") await vlcCommand("pl_forceresume");
  vlcRevision = state.revision;
  return { state: status.state };
}

function authorized(value) {
  return typeof value === "string" && /^[a-f0-9]{24}$/.test(value) &&
    timingSafeEqual(Buffer.from(key), Buffer.from(value));
}

async function json(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 4096) throw new Error("Requête trop longue.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

const server = createServer(async (request, response) => {
  const send = (status, data) => {
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    response.end(JSON.stringify(data));
  };
  if (request.headers.host !== loopback + ":" + port) return send(403, { error: "Adresse locale invalide." });
  const origin = request.headers.origin;
  if (origin && origin !== site) return send(403, { error: "Origine refusée." });
  if (origin === site) response.setHeader("Access-Control-Allow-Origin", site);
  response.setHeader("Access-Control-Allow-Private-Network", "true");
  response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Projection-Local-Key");
  if (request.method === "OPTIONS") { response.writeHead(204); response.end(); return; }
  if (!authorized(request.headers["x-projection-local-key"])) return send(403, { error: "Code de l’assistant incorrect." });
  const url = new URL(request.url, "http://" + loopback + ":" + port);
  try {
    if (request.method === "GET" && url.pathname === "/status") {
      await Promise.all([run(ffmpeg, ["-version"]), run(ffprobe, ["-version"])]);
      if (!vlc) throw new Error("VLC est introuvable sur ce PC.");
      return send(200, { ready: true, tracks: true });
    }
    if (request.method === "POST" && url.pathname === "/pick") return send(200, await pickFiles());
    if (request.method === "GET" && url.pathname === "/segment") {
      const audio = url.searchParams.get("audio");
      const content = await segment(getFile(url.searchParams.get("id")), Number(url.searchParams.get("n")), audio === null ? undefined : Number(audio));
      response.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": content.length, "Cache-Control": "no-store" });
      response.end(content);
      return;
    }
    if (request.method === "GET" && url.pathname === "/subtitle") {
      const track = getFile(url.searchParams.get("id")).captions[Number(url.searchParams.get("n"))];
      if (!track) throw new Error("Ce sous-titre est indisponible.");
      response.writeHead(200, { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "no-store" });
      response.end(track.vtt);
      return;
    }
    if (request.method === "POST" && url.pathname === "/stop") {
      const input = await json(request);
      const task = synchronizing.catch(() => {}).then(async () => {
        if (vlcProcess && input.id === vlcFile) {
          await vlcCommand("pl_stop").catch(() => {});
          vlcFile = undefined; vlcRevision = undefined;
        }
      });
      synchronizing = task;
      await task;
      return send(200, {});
    }
    if (request.method === "POST" && url.pathname === "/vlc") {
      const input = await json(request);
      const film = getFile(input.id);
      if (!Number.isFinite(input.position) || input.position < 0 || input.position > film.duration + 1 ||
          !Number.isFinite(input.rate) || input.rate < 0.25 || input.rate > 2 || typeof input.playing !== "boolean" ||
          !Number.isFinite(input.revision) ||
          (input.audio !== undefined && !film.audioTracks.some(({ id }) => id === input.audio)) ||
          (input.subtitle !== undefined && (!Number.isSafeInteger(input.subtitle) ||
            (input.subtitle !== -1 && !film.captions[input.subtitle])))) throw new Error("État de lecture invalide.");
      const state = { ...input, receivedAt: Date.now() };
      const next = synchronizing.catch(() => {}).then(() => syncVlc(film, state));
      synchronizing = next;
      return send(200, await next);
    }
    return send(404, { error: "Action inconnue." });
  } catch (error) {
    return send(400, { error: error.code === "ENOENT" ? "Installe FFmpeg et FFprobe puis ajoute-les au PATH." : String(error.message).slice(0, 220) });
  }
});
if (import.meta.main) {
  server.listen(port, loopback, () => {
    console.log("");
    console.log("Projection commune — Assistant VLC");
    console.log("Code de connexion : " + key);
    console.log("Saisis ce code dans Projection commune → VLC direct. Garde cette fenêtre ouverte.");
    console.log("");
  });
  server.on("error", (error) => { console.error("Impossible de démarrer l’assistant :", error.message); process.exitCode = 1; });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { vlcProcess?.kill(); server.close(() => process.exit()); });
}
