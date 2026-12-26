import { useCallback, useEffect, useRef, useState } from 'react';

export interface ReadAloudState {
  supported: boolean;
  isSpeaking: boolean;
  start: (text: string) => boolean;
  stop: () => void;
  toggle: (text: string) => boolean;
}

/**
 * Quiet Phase 5 Read-Aloud Proofreading hook tucked inside the top `···` menu.
 * Uses native Web Speech Synthesis (zh-CN preference) to read the chapter aloud
 * paragraph by paragraph so the writer can catch awkward cadence by ear.
 */
export function useReadAloud(): ReadAloudState {
  const supported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined';

  const [isSpeaking, setIsSpeaking] = useState(false);
  const queueRef = useRef<string[]>([]);
  const cancelledRef = useRef(false);

  const stop = useCallback(() => {
    cancelledRef.current = true;
    queueRef.current = [];
    if (supported) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, [supported]);

  const speakNext = useCallback(() => {
    if (!supported || cancelledRef.current) {
      setIsSpeaking(false);
      return;
    }
    const next = queueRef.current.shift();
    if (!next) {
      setIsSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(next);
    utterance.lang = 'zh-CN';
    utterance.rate = 0.96;

    const voices = window.speechSynthesis.getVoices();
    const zhVoice =
      voices.find((v) => v.lang.toLowerCase().startsWith('zh-cn')) ??
      voices.find((v) => v.lang.toLowerCase().startsWith('zh'));
    if (zhVoice) {
      utterance.voice = zhVoice;
    }

    utterance.onend = () => {
      if (!cancelledRef.current) {
        speakNext();
      }
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
    };

    window.speechSynthesis.speak(utterance);
  }, [supported]);

  const start = useCallback(
    (text: string): boolean => {
      if (!supported) return false;
      const chunks = text
        .split(/\n+/)
        .map((line) => line.replace(/[·\s]+/g, ' ').trim())
        .filter((line) => line.length > 0 && line !== '***');

      if (chunks.length === 0) return false;

      window.speechSynthesis.cancel();
      cancelledRef.current = false;
      queueRef.current = chunks;
      setIsSpeaking(true);
      speakNext();
      return true;
    },
    [supported, speakNext],
  );

  const toggle = useCallback(
    (text: string): boolean => {
      if (isSpeaking) {
        stop();
        return false;
      }
      return start(text);
    },
    [isSpeaking, start, stop],
  );

  useEffect(() => {
    return () => {
      if (supported) {
        window.speechSynthesis.cancel();
      }
    };
  }, [supported]);

  return { supported, isSpeaking, start, stop, toggle };
}
