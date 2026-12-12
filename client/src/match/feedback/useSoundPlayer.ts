import { useCallback, useEffect, useRef } from "react";

function createAudioContext() {
  try {
    return new AudioContext({ latencyHint: "interactive" });
  } catch {
    return undefined;
  }
}

function createSoundPlayer(urls: readonly string[]) {
  const context = createAudioContext();
  const controller = new AbortController();
  const decoded = new Map<string, AudioBuffer>();
  const sources = new Map<AudioBufferSourceNode, string>();
  const media = new Map<HTMLAudioElement, string>();
  let enabled = false;

  if (context) {
    for (const url of new Set(urls)) {
      void fetch(url, { signal: controller.signal }).then(async (response) => {
        if (!response.ok) return;
        const buffer = await context.decodeAudioData(await response.arrayBuffer());
        if (!controller.signal.aborted) decoded.set(url, buffer);
      }).catch(() => undefined);
    }
  }

  function unlock() {
    enabled = true;
    if (context && context.state !== "running" && context.state !== "closed") {
      void context.resume().catch(() => undefined);
    }
  }

  function stop(keep?: string) {
    for (const [source, url] of sources) {
      if (url !== keep) source.stop();
    }
    for (const [clip, url] of media) {
      if (url === keep) continue;
      clip.onended = null;
      clip.onerror = null;
      clip.pause();
      media.delete(clip);
    }
  }

  function play(url: string, volume: number) {
    if (!enabled) return;
    const buffer = decoded.get(url);
    if (context?.state === "running" && buffer) {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      gain.gain.value = volume;
      source.connect(gain).connect(context.destination);
      sources.set(source, url);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        sources.delete(source);
      };
      source.start();
      return;
    }

    const clip = new Audio(url);
    const release = () => {
      clip.onended = null;
      clip.onerror = null;
      media.delete(clip);
    };
    media.set(clip, url);
    clip.onended = release;
    clip.onerror = release;
    clip.volume = volume;
    void clip.play().catch(release);
  }

  return {
    unlock, play, stop,
    close() {
      controller.abort();
      stop();
      void context?.close().catch(() => undefined);
    },
  };
}

export function useSoundPlayer(urls: readonly string[]) {
  const player = useRef<ReturnType<typeof createSoundPlayer>>();
  const play = useCallback((url: string, volume = 0.55) => player.current?.play(url, volume), []);
  const stop = useCallback((keep?: string) => player.current?.stop(keep), []);

  useEffect(() => {
    const current = createSoundPlayer(urls);
    player.current = current;
    // Touch release and click qualify as user gestures for iOS audio.
    const gestures: Array<keyof WindowEventMap> = ["touchend", "click", "pointerdown", "keydown"];
    for (const gesture of gestures) window.addEventListener(gesture, current.unlock, true);
    return () => {
      for (const gesture of gestures) window.removeEventListener(gesture, current.unlock, true);
      current.close();
      player.current = undefined;
    };
  }, [urls]);

  return { play, stop };
}
