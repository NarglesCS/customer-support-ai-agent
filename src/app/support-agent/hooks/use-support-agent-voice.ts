"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import type {
  BrowserRecognition,
  BrowserWindow,
} from "../support-agent-console.types";

type UseSupportAgentVoiceOptions = {
  onTranscriptReady: (transcript: string) => void;
  onStatusChange: (status: string) => void;
};

function subscribeToVoiceSupport() {
  return () => {};
}

function getVoiceSupportSnapshot() {
  if (typeof window === "undefined") return false;
  const browserWindow = window as BrowserWindow;
  return Boolean(
    browserWindow.SpeechRecognition ||
      browserWindow.webkitSpeechRecognition,
  );
}

function getVoiceSupportServerSnapshot() {
  return false;
}

export function useSupportAgentVoice({
  onTranscriptReady,
  onStatusChange,
}: UseSupportAgentVoiceOptions) {
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState("");
  const [error, setError] = useState("");
  const supported = useSyncExternalStore(
    subscribeToVoiceSupport,
    getVoiceSupportSnapshot,
    getVoiceSupportServerSnapshot,
  );
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const voiceDraftRef = useRef("");

  useEffect(
    () => () => {
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        recognition.stop();
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    },
    [],
  );

  const stopListening = useCallback(() => {
    const previousRecognition = recognitionRef.current;
    recognitionRef.current = null;
    if (previousRecognition) {
      previousRecognition.onresult = null;
      previousRecognition.onerror = null;
      previousRecognition.onend = null;
      previousRecognition.stop();
    }
    setListening(false);
  }, []);

  const cancelSpeech = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  }, []);

  const speakResponse = useCallback(
    (text: string) => {
      if (
        typeof window === "undefined" ||
        !("speechSynthesis" in window) ||
        !text
      ) {
        return;
      }
      cancelSpeech();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.onstart = () => setSpeaking(true);
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utterance);
    },
    [cancelSpeech],
  );

  const startListening = useCallback(() => {
    if (!supported || typeof window === "undefined") {
      setError("Live voice input is not supported by this browser.");
      return;
    }

    const browserWindow = window as BrowserWindow;
    const Recognition =
      browserWindow.SpeechRecognition ??
      browserWindow.webkitSpeechRecognition;
    if (!Recognition) {
      setError("Live voice input is not supported by this browser.");
      return;
    }

    recognitionRef.current?.stop();
    voiceDraftRef.current = "";
    setLiveTranscript("");
    setError("");
    const recognition = new Recognition();
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.lang = "en-US";
    recognition.onresult = (event) => {
      if (recognitionRef.current !== recognition) return;
      let interim = "";
      const finalParts: string[] = [];
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalParts.push(result[0].transcript.trim());
        else interim += result[0].transcript;
      }
      if (finalParts.length > 0) {
        voiceDraftRef.current = [
          voiceDraftRef.current,
          ...finalParts,
        ].filter(Boolean).join(" ");
      }
      setLiveTranscript(
        [voiceDraftRef.current, interim.trim()].filter(Boolean).join(" "),
      );
    };
    recognition.onerror = (event) => {
      if (recognitionRef.current !== recognition) return;
      setError(
        event.error === "not-allowed"
          ? "Allow microphone access in your browser to use voice mode."
          : "Voice input stopped. You can retry or type your message.",
      );
    };
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      setListening(false);
      recognitionRef.current = null;
      const transcript = voiceDraftRef.current.trim();
      if (transcript) onTranscriptReady(transcript);
    };
    recognitionRef.current = recognition;
    setListening(true);
    onStatusChange("Listening for your message");
    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setListening(false);
      setError("The microphone could not be started. Please try again.");
    }
  }, [onStatusChange, onTranscriptReady, supported]);

  const reset = useCallback(() => {
    voiceDraftRef.current = "";
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      recognition.stop();
    }
    setListening(false);
    cancelSpeech();
    setLiveTranscript("");
    setError("");
  }, [cancelSpeech]);

  const clearError = useCallback(() => setError(""), []);

  return {
    clearError,
    cancelSpeech,
    error,
    listening,
    liveTranscript,
    reset,
    speaking,
    speakResponse,
    startListening,
    stopListening,
    supported,
  };
}
