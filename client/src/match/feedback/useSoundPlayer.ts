import { useCallback, useEffect, useRef, useState } from "react";
import { readLocalPreference, writeLocalPreference } from "../../localPreferences";

export const defaultSoundVolume = 0.55;
const soundVolumeKey = "colonist-sound-volume";

function createAudioContext() {
  try {
    const Context = window.AudioContext ??
      (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return Context ? new Context() : undefined;
  } catch {
    return undefined;
  }
}

function createSoundPlayer(urls: readonly string[], foregroundUrls: readonly string[], volume: number) {
  let context: AudioContext | undefined;
  let masterGain: GainNode | undefined;
  let effectsGain: GainNode | undefined;
  const foreground = new Set(foregroundUrls);
  const controller = new AbortController();
  const decoded = new Map<string, AudioBuffer>();
  const sources = new Map<AudioBufferSourceNode, string>();
  const media = new Map<HTMLAudioElement, { url: string; refreshVolume: () => void; stop: () => void }>();
  let enabled = false;
  let masterVolume = volume / 100;
  let effectsVolume = 1;

  function updateMix() {
    const foregroundPlaying = [...sources.values()].some((url) => foreground.has(url)) ||
      [...media.values()].some(({ url }) => foreground.has(url));
    const nextVolume = foregroundPlaying ? 0.3 : 1;
    if (effectsVolume === nextVolume) return;
    effectsVolume = nextVolume;
    if (effectsGain && context) effectsGain.gain.setTargetAtTime(nextVolume, context.currentTime, 0.025);
    for (const clip of media.values()) clip.refreshVolume();
  }

  const assets = new Map([...new Set(urls)].map((url) => [url,
    fetch(url, { signal: controller.signal })
      .then((response) => response.ok ? response.arrayBuffer() : undefined)
      .catch(() => undefined),
  ]));

  function unlock() {
    if (masterVolume === 0) return;
    if (!enabled) {
      try {
        const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
        if (session) session.type = "playback";
      } catch {
        // Embedded browsers can restrict audio session changes.
      }
    }
    enabled = true;
    if (!context) {
      const audio = createAudioContext();
      if (!audio) return;
      context = audio;
      masterGain = audio.createGain();
      effectsGain = audio.createGain();
      masterGain.gain.value = masterVolume;
      effectsGain.gain.value = effectsVolume;
      effectsGain.connect(masterGain).connect(audio.destination);
      for (const [url, asset] of assets) {
        void asset.then(async (bytes) => {
          if (!bytes || controller.signal.aborted) return;
          const buffer = await audio.decodeAudioData(bytes);
          if (!controller.signal.aborted) decoded.set(url, buffer);
        }).catch(() => undefined);
      }
    }
    if (context.state === "running" || context.state === "closed") return;
    void context.resume().catch(() => undefined);
    // Prime the output synchronously during the gesture in mobile WebViews.
    const silence = context.createBufferSource();
    silence.buffer = context.createBuffer(1, 1, context.sampleRate);
    silence.connect(context.destination);
    silence.onended = () => silence.disconnect();
    silence.start();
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
      source.connect(gain).connect(foreground.has(url) ? masterGain : effectsGain ?? masterGain);
      sources.set(source, url);
      updateMix();
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        sources.delete(source);
        updateMix();
      };
      source.start(start);
      return;
    }

    // Some browsers (notably iOS WebViews) let only one media element play at a time, so starting
    // another clip pauses the award clip. Effects are ducked to 30% under an award anyway: skip them.
    if (!foreground.has(url) && [...media.values()].some((clip) => foreground.has(clip.url))) return;
    const clip = new Audio(url);
    let frame = 0;
    function refreshVolume() {
      const fade = Number.isFinite(clip.duration) ? Math.min(fadeOut, clip.duration * 0.4) : 0;
      const tail = fade > 0 ? Math.max(0, Math.min(1, (clip.duration - clip.currentTime) / fade)) : 1;
      clip.volume = Math.min(1, volume * masterVolume) * tail * (foreground.has(url) ? 1 : effectsVolume);
    }
    function updateFade() {
      refreshVolume();
      frame = requestAnimationFrame(updateFade);
    }
    const release = () => {
      cancelAnimationFrame(frame);
      clip.onended = null;
      clip.onerror = null;
      clip.onpause = null;
      media.delete(clip);
      updateMix();
    };
    media.set(clip, { url, refreshVolume, stop: () => {
      clip.pause();
      release();
    } });
    clip.onended = release;
    clip.onerror = release;
    // A clip the browser pauses never fires "ended"; release it so it stops ducking other sounds.
    clip.onpause = release;
    updateMix();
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

export function useSoundPlayer(urls: readonly string[], foregroundUrls: readonly string[]) {
  const player = useRef<ReturnType<typeof createSoundPlayer>>();
  const [soundVolume, setSoundVolume] = useState(() => {
    const saved = readLocalPreference(soundVolumeKey);
    return typeof saved === "number" && saved >= 0 && saved <= 100 ? saved : 100;
  });
  const currentVolume = useRef(soundVolume);
  function changeSoundVolume(value: number) {
    currentVolume.current = value;
    player.current?.setVolume(value);
    setSoundVolume(value);
    writeLocalPreference(soundVolumeKey, value);
  }
  const play = useCallback((url: string, volume = defaultSoundVolume, fadeOut = 0) =>
    player.current?.play(url, volume, fadeOut), []);
  const stop = useCallback((keep?: string) => player.current?.stop(keep), []);

  useEffect(() => {
    const current = createSoundPlayer(urls, foregroundUrls, currentVolume.current);
    player.current = current;
    // Touch release and click qualify as user gestures for iOS audio.
    const gestures: Array<keyof WindowEventMap> = ["touchend", "pointerup", "click", "keydown"];
    for (const gesture of gestures) window.addEventListener(gesture, current.unlock, true);
    return () => {
      for (const gesture of gestures) window.removeEventListener(gesture, current.unlock, true);
      current.close();
      player.current = undefined;
    };
  }, [urls, foregroundUrls]);

  return { play, stop, soundVolume, changeSoundVolume };
}
