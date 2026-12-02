import { directPath, maxDirectSegment, type DirectInbox, type DirectSignal } from "@/lib/direct-media";
import type { Clip } from "@/lib/projection";
import { mediaRequest } from "./file-upload";

const companionOrigin = "http://127.0.0.1:48971";
const packetSize = 16 * 1024;
const bufferLimit = 384 * 1024;
const iceServers = [{ urls: "stun:stun.l.google.com:19302" }];

export async function companionRequest(path: string, key: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("X-Projection-Local-Key", key);
  const target: RequestInit & { targetAddressSpace: "loopback" } = {
    ...init, headers, cache: "no-store", targetAddressSpace: "loopback",
  };
  let result: Response;
  try {
    result = await fetch(companionOrigin + path, target);
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new Error("L’assistant VLC ne répond pas. Lance-le et autorise l’accès local dans ton navigateur.");
  }
  if (!result.ok) {
    const detail: unknown = await result.json().catch(() => null);
    throw new Error(detail && typeof detail === "object" && "error" in detail && typeof detail.error === "string"
      ? detail.error : "L’assistant VLC n’a pas pu ouvrir la vidéo.");
  }
  return result;
}

export function companionPost(path: string, key: string, body: object, signal?: AbortSignal) {
  return companionRequest(path, key, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });
}

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

function waitForIce(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(finish, 4500);
    function finish() {
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", change);
      resolve();
    }
    function change() { if (peer.iceGatheringState === "complete") finish(); }
    peer.addEventListener("icegatheringstatechange", change);
  });
}

function packetMetadata(raw: string): { number?: number; size?: number; error?: string; subtitle?: boolean; audio?: number; bitmap?: number } {
  try {
    const data: unknown = JSON.parse(raw);
    return data && typeof data === "object" ? data : {};
  } catch { return {}; }
}

type Download = {
  number: number;
  subtitle: boolean;
  resolve(value: ArrayBuffer): void;
  reject(error: Error): void;
  timer: ReturnType<typeof setTimeout>;
  data?: Uint8Array<ArrayBuffer>;
  written: number;
};

export function connectDirect(code: string, clip: Clip, token: string, localKey: string | null, onProblem: (message: string) => void) {
  const address = directPath(code);
  const abort = new AbortController();
  const publications = new Map<string, RTCPeerConnection>();
  let guest: RTCPeerConnection | undefined;
  let channel: RTCDataChannel | undefined;
  let captionChannel: RTCDataChannel | undefined;
  const downloads = new Map<boolean, Download>();
  const transfers = new Map<boolean, Promise<unknown>>();
  let cursor = 0;
  let host = false;
  let failed = false;

  function fail(error: unknown) {
    if (abort.signal.aborted || failed) return;
    failed = true;
    onProblem(error instanceof Error ? error.message : "Le partage direct n’a pas pu démarrer.");
  }

  function cancelDownload(error: Error, subtitle: boolean) {
    const pending = downloads.get(subtitle);
    if (!pending) return;
    downloads.delete(subtitle);
    clearTimeout(pending.timer);
    pending.reject(error);
  }

  async function sendSignal(recipient: string, peer: RTCPeerConnection, type: "offer" | "answer") {
    await waitForIce(peer);
    if (!peer.localDescription || abort.signal.aborted || peer.signalingState === "closed") return;
    await mediaRequest(address, token, { body: { action: "signal", clip: clip.key, recipient, type, sdp: peer.localDescription.sdp },
      signal: abort.signal });
  }

  async function fetchLocal(number: number, subtitle: boolean, audio?: number, bitmap?: number) {
    if (!localKey) throw new Error("Reconnecte l’assistant VLC de la personne qui partage.");
    const query = new URLSearchParams({ id: clip.id, n: String(number) });
    if (!subtitle && audio !== undefined) query.set("audio", String(audio));
    if (!subtitle && bitmap !== undefined) query.set("bitmap", String(bitmap));
    const result = await companionRequest(`/${subtitle ? "subtitle" : "segment"}?${query}`, localKey, { signal: abort.signal });
    const data = await result.arrayBuffer();
    if (!data.byteLength || data.byteLength > maxDirectSegment) throw new Error("Le segment vidéo est invalide.");
    return data;
  }

  function serve(peerChannel: RTCDataChannel) {
    let sending = false;
    peerChannel.onmessage = async (event) => {
      if (sending || typeof event.data !== "string" || abort.signal.aborted) return;
      const { number, subtitle: requestedSubtitle, audio, bitmap } = packetMetadata(event.data);
      if (typeof number !== "number" || !Number.isSafeInteger(number) || number < 0) return;
      const subtitle = requestedSubtitle === true;
      if (audio !== undefined && (!Number.isSafeInteger(audio) || audio < 0)) return;
      if (bitmap !== undefined && (!Number.isSafeInteger(bitmap) || bitmap < 0)) return;
      sending = true;
      try {
        const data = await fetchLocal(number, subtitle, audio, bitmap);
        if (peerChannel.readyState !== "open") return;
        peerChannel.send(JSON.stringify({ number, subtitle, size: data.byteLength }));
        for (let offset = 0; offset < data.byteLength; offset += packetSize) {
          while (peerChannel.readyState === "open" && peerChannel.bufferedAmount > bufferLimit) await wait(18);
          if (peerChannel.readyState !== "open" || abort.signal.aborted) return;
          peerChannel.send(data.slice(offset, offset + packetSize));
        }
      } catch {
        if (peerChannel.readyState === "open") peerChannel.send(JSON.stringify({ number, subtitle,
          error: subtitle ? "Le sous-titre n’est pas disponible sur le PC qui partage." : "Le PC qui partage n’a pas pu lire ce passage." }));
      } finally { sending = false; }
    };
  }

  function receive(event: MessageEvent, text: boolean) {
    const pending = downloads.get(text);
    if (!pending) return;
    if (typeof event.data === "string") {
      const { number, size, error, subtitle } = packetMetadata(event.data);
      if (number !== pending.number || (subtitle === true) !== pending.subtitle) return;
      if (error || typeof size !== "number" || !Number.isInteger(size) || size <= 0 || size > maxDirectSegment) {
        cancelDownload(new Error(error || "Segment distant invalide."), text);
      } else {
        pending.data = new Uint8Array(size);
        pending.written = 0;
      }
    } else if (pending.data && event.data instanceof ArrayBuffer) {
      if (pending.written + event.data.byteLength > pending.data.length) {
        cancelDownload(new Error("Le segment distant est trop long."), text);
        return;
      }
      pending.data.set(new Uint8Array(event.data), pending.written);
      pending.written += event.data.byteLength;
      if (pending.written === pending.data.length) {
        clearTimeout(pending.timer);
        downloads.delete(text);
        pending.resolve(pending.data.buffer);
      }
    }
  }

  async function reply(signal: DirectSignal) {
    if (host && signal.type === "offer") {
      publications.get(signal.sender)?.close();
      if (publications.size >= 8 && !publications.has(signal.sender)) return;
      const peer = new RTCPeerConnection({ iceServers });
      publications.set(signal.sender, peer);
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === "failed" && publications.get(signal.sender) === peer) {
          publications.delete(signal.sender);
          peer.close();
        }
      };
      peer.ondatachannel = (event) => serve(event.channel);
      await peer.setRemoteDescription({ type: "offer", sdp: signal.sdp });
      await peer.setLocalDescription(await peer.createAnswer());
      await sendSignal(signal.sender, peer, "answer");
    } else if (!host && signal.type === "answer" && signal.sender === clip.direct?.owner && guest?.signalingState === "have-local-offer") {
      await guest.setRemoteDescription({ type: "answer", sdp: signal.sdp });
    }
  }

  const ready = (async () => {
    const inbox = await mediaRequest<DirectInbox>(address, token, { method: "GET", signal: abort.signal });
    host = inbox.self === clip.direct?.owner;
    if (host && !localKey) throw new Error("Reconnecte ton assistant VLC pour reprendre ce partage.");
    if (!host) {
      if (!clip.direct || typeof RTCPeerConnection === "undefined") throw new Error("Ce navigateur ne gère pas le partage direct.");
      guest = new RTCPeerConnection({ iceServers });
      channel = guest.createDataChannel("projection", { ordered: true });
      channel.binaryType = "arraybuffer";
      channel.onmessage = (event) => receive(event, false);
      channel.onclose = () => cancelDownload(new Error("La connexion au PC qui partage a été fermée."), false);
      captionChannel = guest.createDataChannel("sous-titres", { ordered: true });
      captionChannel.binaryType = "arraybuffer";
      captionChannel.onmessage = (event) => receive(event, true);
      captionChannel.onclose = () => cancelDownload(new Error("La connexion des sous-titres a été fermée."), true);
      await guest.setLocalDescription(await guest.createOffer());
      await sendSignal(clip.direct.owner, guest, "offer");
    }
    void (async () => {
      while (!abort.signal.aborted && !failed) {
        try {
          const box = await mediaRequest<DirectInbox>(`${address}?clip=${clip.key}&after=${cursor}`, token,
            { method: "GET", signal: abort.signal });
          for (const signal of box.signals) {
            cursor = signal.id;
            if (host) void reply(signal).catch(() => {});
            else await reply(signal);
          }
        } catch {
          if (!abort.signal.aborted) await wait(700);
        }
        await wait(host ? 950 : channel?.readyState === "open" ? 2800 : 650);
      }
    })();
    if (!host) {
      const deadline = Date.now() + 24_000;
      while (!abort.signal.aborted && channel?.readyState !== "open" && Date.now() < deadline &&
        guest?.connectionState !== "failed" && guest?.connectionState !== "closed") await wait(100);
      if (channel?.readyState !== "open") throw new Error("Connexion directe indisponible sur ce réseau, ou le PC qui partage est hors ligne.");
    }
    return { host };
  })();
  void ready.catch(fail);

  function requestPiece(number: number, subtitle: boolean, audio?: number, bitmap?: number) {
    const piece = (transfers.get(subtitle) ?? Promise.resolve()).then(async (): Promise<ArrayBuffer> => {
      await ready;
      if (abort.signal.aborted) throw new Error("Partage arrêté.");
      if (host) return fetchLocal(number, subtitle, audio, bitmap);
      const connection = subtitle ? captionChannel : channel;
      if (subtitle) {
        const until = Date.now() + 3000;
        while (connection?.readyState === "connecting" && Date.now() < until && !abort.signal.aborted) await wait(50);
      }
      if (connection?.readyState !== "open") throw new Error("La connexion au PC qui partage est coupée.");
      return new Promise((resolve, reject) => {
        downloads.set(subtitle, { number, subtitle, resolve, reject, written: 0,
          timer: setTimeout(() => {
            cancelDownload(new Error(subtitle ? "La piste de sous-titres met trop de temps à arriver." : "Le PC distant met trop de temps à envoyer ce passage."), subtitle);
          }, subtitle ? 95_000 : bitmap !== undefined ? 155_000 : 65_000) });
        try { connection.send(JSON.stringify({ number, subtitle, audio, bitmap })); }
        catch { cancelDownload(new Error("Impossible de joindre le PC distant."), subtitle); }
      });
    });
    transfers.set(subtitle, piece.catch(() => {}));
    return piece;
  }

  return {
    ready,
    segment: (number: number, audio?: number, bitmap?: number) => requestPiece(number, false, audio, bitmap),
    subtitle: (number: number) => requestPiece(number, true),
    close() {
      abort.abort();
      for (const kind of downloads.keys()) cancelDownload(new Error("Partage arrêté."), kind);
      guest?.close();
      for (const peer of publications.values()) peer.close();
    },
  };
}
