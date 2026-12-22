import type { SlideData } from '../types/studio';
import { clientLogger } from './clientLogger';

/**
 * Decodes real PCM amplitude peaks from an uploaded audio file via Web Audio API.
 */
export async function decodeAudioWaveformPeaks(file: File, barCount = 116): Promise<{
  peaks: number[];
  durationSec: number;
}> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is unavailable in this browser.');
  }
  const ctx = new AudioCtx();
  try {
    const buf = await file.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(buf);
    const channelData = audioBuf.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channelData.length / barCount));
    const peaks: number[] = [];

    for (let i = 0; i < barCount; i++) {
      const start = i * blockSize;
      let sum = 0;
      let count = 0;
      for (let j = 0; j < blockSize && start + j < channelData.length; j += Math.max(1, Math.floor(blockSize / 64))) {
        sum += Math.abs(channelData[start + j]);
        count += 1;
      }
      peaks.push(count > 0 ? sum / count : 0);
    }

    const maxPeak = Math.max(...peaks, 0.001);
    return {
      peaks: peaks.map((p) => Number(Math.max(0.08, Math.min(1, p / maxPeak)).toFixed(3))),
      durationSec: audioBuf.duration,
    };
  } finally {
    ctx.close().catch(() => {});
  }
}

/**
 * Computes beat envelope heights matching the real synthesized beat pattern for built-in Web Audio tracks.
 */
export function generateSynthEnvelope(trackId: string, bpm: number, durationSec: number, barCount = 116): number[] {
  const beatInterval = 60 / Math.max(60, bpm);
  const bars: number[] = [];

  for (let i = 0; i < barCount; i++) {
    const t = (i / Math.max(1, barCount - 1)) * Math.max(2, durationSec);
    const eighthInterval = beatInterval / 2;
    const step = Math.floor(t / eighthInterval) % 8;
    const stepPhase = (t % eighthInterval) / eighthInterval;

    // Mirror exact kick/chord/hi-hat envelope used by ZeroMotionAudioEngine
    const isKick = step === 0 || step === 4 || (trackId === 'cyber-pop-drive' && step === 6);
    const isHat = trackId !== 'keynote-ambient' && step % 2 === 1;
    const kickLevel = isKick ? Math.exp(-stepPhase * 4.2) * 0.72 : 0;
    const padLevel = 0.24 + 0.14 * Math.exp(-((t % (beatInterval * 4)) / (beatInterval * 4)) * 2.2);
    const hatLevel = isHat ? Math.exp(-stepPhase * 6.5) * 0.28 : 0;

    bars.push(Number(Math.min(1, Math.max(0.14, kickLevel + padLevel + hatLevel)).toFixed(3)));
  }

  return bars;
}

export function computeBeatTimes(bpm: number, durationSec: number): number[] {
  const interval = 60 / Math.max(60, bpm);
  const beats: number[] = [];
  for (let t = 0; t <= durationSec + 0.01; t += interval) {
    beats.push(Number(t.toFixed(3)));
  }
  return beats;
}

export function snapSlidesToBeats(slides: SlideData[], bpm: number): SlideData[] {
  const beatSec = 60 / Math.max(60, bpm);
  const snapUnit = beatSec * 2;
  return slides.map((slide) => {
    const beats = Math.max(2, Math.round(slide.durationSec / snapUnit));
    const snapped = Number((beats * snapUnit).toFixed(2));
    return {
      ...slide,
      durationSec: Math.min(12, Math.max(1.8, snapped)),
    };
  });
}

class ZeroMotionAudioEngine {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private masterGain: GainNode | null = null;
  private step = 0;
  private isPlaying = false;

  private ensureContext(): AudioContext | null {
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.25;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch((err) => {
          clientLogger.warn('audio', 'AudioContext resume deferred by browser policy', { error: err });
        });
      }
      return this.ctx;
    } catch (err) {
      clientLogger.warn('audio', 'Unable to initialize Web Audio', { error: err });
      return null;
    }
  }

  public setVolume(vol: number) {
    const clamped = Math.max(0, Math.min(1, vol));
    if (this.masterGain) {
      this.masterGain.gain.value = clamped * 0.35;
    }
    if (this.audioEl) {
      this.audioEl.volume = clamped;
    }
  }

  public start(trackId: string, bpm: number, volume: number, customAudioUrl?: string, startOffsetSec = 0) {
    this.stop();
    this.isPlaying = true;
    this.setVolume(volume);

    if (customAudioUrl) {
      try {
        const audio = new Audio(customAudioUrl);
        audio.volume = Math.max(0, Math.min(1, volume));
        audio.currentTime = Math.max(0, startOffsetSec);
        audio.onerror = () => {
          clientLogger.warn('audio', `Custom audio track failed to play: ${customAudioUrl}`);
        };
        audio.play().catch((err) => {
          clientLogger.warn('audio', 'Custom audio playback blocked', { error: err });
        });
        this.audioEl = audio;
      } catch (err) {
        clientLogger.warn('audio', 'Failed to create Audio element', { error: err });
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    const eighthMs = (60 / Math.max(60, bpm) / 2) * 1000;
    this.step = Math.floor(startOffsetSec / (eighthMs / 1000));

    const chordBanks: Record<string, number[][]> = {
      'future-bass-04': [
        [220, 261.63, 329.63, 392],
        [174.61, 220, 261.63, 329.63],
        [261.63, 329.63, 392, 493.88],
        [196, 246.94, 293.66, 392],
      ],
      'keynote-ambient': [
        [261.63, 329.63, 392],
        [220, 261.63, 329.63],
        [174.61, 220, 293.66],
        [196, 246.94, 329.63],
      ],
      'cyber-pop-drive': [
        [146.83, 220, 293.66, 349.23],
        [174.61, 261.63, 349.23, 440],
        [130.81, 196, 261.63, 329.63],
        [196, 293.66, 392, 493.88],
      ],
      'minimal-eng': [
        [196, 293.66, 392],
        [164.81, 246.94, 329.63],
        [174.61, 261.63, 349.23],
        [196, 293.66, 392],
      ],
    };

    const chords = chordBanks[trackId] ?? chordBanks['future-bass-04'];

    const trigger = () => {
      if (!this.isPlaying || !this.masterGain) return;
      try {
        const now = ctx.currentTime;
        const stepInBar = this.step % 8;
        const barIdx = Math.floor(this.step / 8) % chords.length;

        if (stepInBar === 0 || stepInBar === 4 || (trackId === 'cyber-pop-drive' && stepInBar === 6)) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(125, now);
          osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
          gain.gain.setValueAtTime(0.55, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
          osc.connect(gain);
          gain.connect(this.masterGain);
          osc.start(now);
          osc.stop(now + 0.23);
        }

        if (stepInBar === 0) {
          const chord = chords[barIdx];
          chord.forEach((freq) => {
            const osc = ctx.createOscillator();
            const filter = ctx.createBiquadFilter();
            const gain = ctx.createGain();
            osc.type = trackId === 'minimal-eng' ? 'sine' : 'triangle';
            osc.frequency.setValueAtTime(freq, now);
            filter.type = 'lowpass';
            filter.frequency.setValueAtTime(trackId === 'keynote-ambient' ? 950 : 1800, now);
            const dur = (eighthMs * 7.5) / 1000;
            gain.gain.setValueAtTime(0.001, now);
            gain.gain.linearRampToValueAtTime(0.11, now + 0.04);
            gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
            osc.connect(filter);
            filter.connect(gain);
            gain.connect(this.masterGain!);
            osc.start(now);
            osc.stop(now + dur + 0.02);
          });
        }

        if (trackId !== 'keynote-ambient' && stepInBar % 2 === 1) {
          const notes = chords[barIdx];
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(notes[this.step % notes.length] * 2, now);
          gain.gain.setValueAtTime(0.07, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
          osc.connect(gain);
          gain.connect(this.masterGain);
          osc.start(now);
          osc.stop(now + 0.1);
        }

        this.step += 1;
      } catch (err) {
        clientLogger.warn('audio', 'Synth trigger error', { error: err });
      }
    };

    trigger();
    this.timer = window.setInterval(trigger, eighthMs);
  }

  public stop() {
    this.isPlaying = false;
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
    if (this.audioEl) {
      try {
        this.audioEl.pause();
      } catch {
        // ignore
      }
      this.audioEl = null;
    }
  }
}

export const audioEngine = new ZeroMotionAudioEngine();
