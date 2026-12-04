import { useCallback, useEffect, useRef, useState } from "react";
import {
  microphoneInputs,
  type MicrophoneInput,
} from "../lib/microphoneInputs";

export function useMicrophoneInputs() {
  const [inputs, setInputs] = useState<MicrophoneInput[]>([]);
  const [error, setError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const live = useRef(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      if (!navigator.mediaDevices?.enumerateDevices)
        throw new Error("unavailable");
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!live.current || request !== generation.current) return;
      setInputs(microphoneInputs(devices));
      setError("");
      setLoaded(true);
    } catch {
      if (live.current && request === generation.current)
        setError(
          "No se pudo actualizar la lista de micrófonos. Vuelve a intentar.",
        );
    }
  }, []);
  useEffect(() => {
    live.current = true;
    void refresh();
    const onChange = () => void refresh();
    navigator.mediaDevices?.addEventListener("devicechange", onChange);
    return () => {
      live.current = false;
      generation.current++;
      navigator.mediaDevices?.removeEventListener("devicechange", onChange);
    };
  }, [refresh]);
  return { inputs, loaded, error, refresh };
}
