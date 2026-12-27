import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { encodeSegment, inspectVideo, pictureSettings, sharedFilm, vlcAdjustments } from "../companion/assistant-vlc.mjs";
import { localRoomWorker } from "./local-room-worker.mjs";

const config = [
  "[adjust] # Image properties filter", "contrast=1.1", "#brightness=1", "saturation=1.2",
  "[d3d9_filters]", "brightness=1.5", "[d3d11_filters]", "brightness=1.05", "#contrast=1",
  "[core] # core program", "vout=any", "video-filter=sharpen:adjust",
].join("\r\n");
const adjust = vlcAdjustments(config);
const pq = { color_transfer: "smpte2084", color_primaries: "bt2020", color_space: "bt2020nc" };

test("VLC combine les réglages actifs et ignore les commentaires et valeurs invalides", () => {
  assert.deepEqual(adjust, { brightness: 1.05, contrast: 1.1, saturation: 1.2, hue: 0, gamma: 1 });
  assert.equal(vlcAdjustments(config.replace("vout=any", "vout=direct3d9")).brightness, 1.5);
  assert.equal(vlcAdjustments(config.replace(":adjust", "")), null);
  assert.equal(vlcAdjustments(config.replace("video-filter", "#video-filter")), null);
  assert.equal(vlcAdjustments(config.replace("1.2", "1.2,negate")).saturation, 1);
  assert.equal(vlcAdjustments(config.replace("1.1", "99")).contrast, 1);
});

test("détection par transfert, modes manuels et protection des vidéos SDR", () => {
  const sdr = { ...pq, color_transfer: "bt709", pix_fmt: "yuv420p10le" };
  assert.deepEqual(pictureSettings(sdr, "auto", adjust), { hdr: null, adjust: null });
  assert.deepEqual(pictureSettings(sdr, "all", adjust), { hdr: null, adjust });
  assert.equal(pictureSettings({}, "auto", adjust).hdr, null);
  assert.equal(pictureSettings({}, "pq", adjust).hdr.transfer, "smpte2084");
  assert.equal(pictureSettings(pq, "neutral", adjust).adjust, null);
  assert.ok(pictureSettings(pq, "neutral").hdr);
  assert.deepEqual(pictureSettings(pq, "original", adjust), { hdr: null, adjust: null });
  assert.equal(pictureSettings({ color_transfer: "arib-std-b67", color_range: "pc" }).hdr.range, "full");
});

const { load } = localRoomWorker();
test("le salon reçoit l’indicateur de conversion et aucune valeur du profil local", async () => {
  const { createRoom, updateRoom, getRoom } = load("lib/rooms.ts");
  const { POST } = load("app/api/rooms/[code]/direct/route.ts");
  const host = "a".repeat(32), guest = "b".repeat(32);
  const { code } = await createRoom(host, { name: "Hôte" });
  await updateRoom(code, guest, { action: "join", name: "Invité" });
  const film = sharedFilm({ id: "c".repeat(32), name: "Mire", size: 1024, duration: 5, quality: 1080,
    audio: true, audioTracks: [{ id: 0, stream: 7, label: "VF", default: true }], subtitles: [], bitmapSubtitles: [],
    path: "privé", captions: ["privé"], picture: pictureSettings(pq, "auto", adjust) });
  assert.doesNotMatch(JSON.stringify(film), /privé|picture|stream|brightness|contrast/);
  const publish = files => POST(new Request("https://example.test/direct", { method: "POST",
    headers: { "Content-Type": "application/json", "X-Projection-Session": host },
    body: JSON.stringify({ action: "publish", files }) }), { params: Promise.resolve({ code }) });
  assert.equal((await publish([{ ...film, hdrToSdr: "yes" }])).status, 400);
  assert.equal((await publish([film, { ...film, id: "d".repeat(32), hdrToSdr: undefined }])).status, 200);
  const { state } = await getRoom(code, guest);
  assert.equal(state.current.direct.hdrToSdr, true);
  assert.equal(state.queue[0].direct.hdrToSdr, undefined);
  assert.equal(state.current.direct.audioTracks[0].label, "VF");
});

const ffmpeg = process.env.PROJECTION_FFMPEG || "ffmpeg";
const ffprobe = process.env.PROJECTION_FFPROBE || "ffprobe";
const filters = spawnSync(ffmpeg, ["-hide_banner", "-filters"], { windowsHide: true, encoding: "utf8" }).stdout;
const skip = !filters?.includes(" zscale ") || !filters.includes(" tonemap ") ||
  spawnSync(ffprobe, ["-version"], { windowsHide: true }).status !== 0;
test("FFmpeg convertit PQ et HLG en 1080p BT.709 et préserve le noir et les détails", { skip }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "commune-hdr-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const run = (binary, args, input) => execFileSync(binary, ["-v", "error", ...args],
    { windowsHide: true, input, maxBuffer: 8 * 1024 ** 2 });
  for (const curve of ["smpte2084", "arib-std-b67"]) {
    const file = join(dir, curve + ".mkv");
    // Three 10-bit patches at 0, 100 and 400 cd/m², with no audio.
    const [mid, high] = curve === "smpte2084" ? [509, 636] : [615, 815];
    run(ffmpeg, ["-nostdin", "-f", "lavfi", "-i", "nullsrc=s=384x216:d=0.25:r=24,format=yuv420p10le",
      "-vf", "geq=lum='if(lt(X,128),64,if(lt(X,256)," + mid + "," + high + "))':cb=512:cr=512," +
        "setparams=range=tv:color_primaries=bt2020:colorspace=bt2020nc:color_trc=" + curve,
      "-an", "-c:v", "ffv1", file]);
    const film = await inspectVideo(file, [], "auto", adjust);
    assert.equal(film.picture.hdr.transfer, curve);
    const mp4 = await encodeSegment(film, 0);
    const [video] = JSON.parse(run(ffprobe, ["-show_streams", "-of", "json", "pipe:0"], mp4)).streams;
    assert.deepEqual([video.width, video.height, video.pix_fmt, video.color_range], [1920, 1080, "yuv420p", "tv"]);
    assert.deepEqual([video.color_space, video.color_transfer, video.color_primaries], Array(3).fill("bt709"));
    const pixels = run(ffmpeg, ["-i", "pipe:0", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "pipe:1"], mp4);
    const [black, grey, white] = [320, 960, 1600].map(x => pixels[540 * 1920 + x]);
    assert.ok(black >= 14 && black <= 22 && grey > 155 && white > grey + 15 && white <= 237,
      [curve, black, grey, white].join(" "));
  }
});
