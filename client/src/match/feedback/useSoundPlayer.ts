import { useCallback, useEffect, useRef, useState } from "react";

export const defaultSoundVolume = 0.55;

function createAudioContext() {
  try {
    return new AudioContext({ latencyHint: "interactive" });
  } catch {
    return undefined;
  }
}

function createSoundPlayer(urls: readonly string[]) {
  const context = createAudioContext();
  const masterGain = context?.createGain();
  if (masterGain && context) masterGain.connect(context.destination);
  const controller = new AbortController();
  const decoded = new Map<string, AudioBuffer>();
  const sources = new Map<AudioBufferSourceNode, string>();
  const media = new Map<HTMLAudioElement, { url: string; refreshVolume: () => void; stop: () => void }>();
  let enabled = false;
  let masterVolume = 1;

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
    if (masterVolume === 0) return;
    enabled = true;
    if (context && context.state !== "running" && context.state !== "closed") {
      void context.resume().catch(() => undefined);
    }
  }

  function stop(keep?: string) {
    for (const [source, url] of sources) {
      if (url !== keep) source.stop();
    }
    for (const clip of media.values()) {
      if (clip.url !== keep) clip.stop();
    }
  }

  function play(url: string, volume: number, fadeOut: number) {
    if (!enabled || masterVolume === 0) return;
    const buffer = decoded.get(url);
    if (context?.state === "running" && masterGain && buffer) {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      const start = context.currentTime;
      const fade = Math.min(fadeOut, buffer.duration * 0.4);
      gain.gain.setValueAtTime(volume, start);
      if (fade > 0) {
        gain.gain.setValueAtTime(volume, start + buffer.duration - fade);
        gain.gain.linearRampToValueAtTime(0, start + buffer.duration);
      }
      source.connect(gain).connect(masterGain);
      sources.set(source, url);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        sources.delete(source);
      };
      source.start(start);
      return;
    }

    const clip = new Audio(url);
    let frame = 0;
    function refreshVolume() {
      const fade = Number.isFinite(clip.duration) ? Math.min(fadeOut, clip.duration * 0.4) : 0;
      const tail = fade > 0 ? Math.max(0, Math.min(1, (clip.duration - clip.currentTime) / fade)) : 1;
      clip.volume = Math.min(1, volume * masterVolume) * tail;
    }
    function updateFade() {
      refreshVolume();
      frame = requestAnimationFrame(updateFade);
    }
    const release = () => {
      cancelAnimationFrame(frame);
      clip.onended = null;
      clip.onerror = null;
      media.delete(clip);
    };
    media.set(clip, { url, refreshVolume, stop: () => {
      clip.pause();
      release();
    } });
    clip.onended = release;
    clip.onerror = release;
    refreshVolume();
    void clip.play().then(() => {
      if (fadeOut > 0 && media.has(clip)) updateFade();
    }, release);
  }

  return {
    unlock, play, stop,
    setVolume(value: number) {
      masterVolume = value / 100;
      if (masterGain) masterGain.gain.value = masterVolume;
      for (const clip of media.values()) clip.refreshVolume();
      if (masterVolume === 0) stop();
      else unlock();
    },
    close() {
      controller.abort();
      stop();
      void context?.close().catch(() => undefined);
    },
  };
}

export function useSoundPlayer(urls: readonly string[]) {
  const player = useRef<ReturnType<typeof createSoundPlayer>>();
  const [soundVolume, setSoundVolume] = useState(100);
  function changeSoundVolume(value: number) {
    player.current?.setVolume(value);
    setSoundVolume(value);
  }
  const play = useCallback((url: string, volume = defaultSoundVolume, fadeOut = 0) =>
    player.current?.play(url, volume, fadeOut), []);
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

  return { play, stop, soundVolume, changeSoundVolume };
}
