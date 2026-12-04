import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { FocusEvent, PointerEvent } from "react";
import { createPortal } from "react-dom";
import { findGuitarChord } from "../lib/guitarChords";
import { chordPreviewPosition } from "../lib/chordPreviewPosition";
import { ChordDiagram } from "./ChordDiagram";
import type { Instrument } from "../lib/instrument";
import { findPianoChord } from "../lib/pianoChords";
import { PianoDiagram } from "./PianoDiagram";

interface Target {
  element: HTMLButtonElement;
  label: string;
}
const trigger = (node: EventTarget | null) =>
  node instanceof Element
    ? node.closest<HTMLButtonElement>("button[data-chord]")
    : null;

export function useChordPreview(instrument: Instrument = "guitar") {
  const id = useId();
  const card = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLButtonElement | null>(null);
  const opening = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const closing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [target, setTarget] = useState<Target | null>(null);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const hold = () => clearTimeout(closing.current);
  const dismiss = useCallback(() => {
    clearTimeout(opening.current);
    clearTimeout(closing.current);
    setTarget(null);
  }, []);
  useEffect(
    () => () => {
      clearTimeout(opening.current);
      clearTimeout(closing.current);
    },
    [],
  );
  const show = (element: HTMLButtonElement, immediate = false) => {
    const label = element.dataset.chord;
    if (!label || label === "N" || element.disabled) return;
    hold();
    clearTimeout(opening.current);
    if (target?.element === element && target.label === label) return;
    const reveal = () => {
      if (!element.isConnected) return;
      setPosition(null);
      setTarget({ element, label });
    };
    if (immediate) reveal();
    else opening.current = setTimeout(reveal, 150);
  };
  const leave = () => {
    clearTimeout(opening.current);
    hold();
    if (target?.element === focused.current) return;
    closing.current = setTimeout(() => setTarget(null), 120);
  };
  useLayoutEffect(() => {
    if (!target || !card.current) return;
    const element = target.element,
      popup = card.current;
    element.setAttribute(
      "aria-describedby",
      [
        ...new Set([
          ...(element
            .getAttribute("aria-describedby")
            ?.split(/\s+/)
            .filter(Boolean) ?? []),
          id,
        ]),
      ].join(" "),
    );
    const place = () => {
      if (!element.isConnected || !element.getClientRects().length) {
        dismiss();
        return;
      }
      const label = element.dataset.chord;
      if (!label || label === "N") {
        dismiss();
        return;
      }
      if (label !== target.label) {
        setTarget({ element, label });
        return;
      }
      const rect = element.getBoundingClientRect();
      const container = element.closest<HTMLElement>(
        ".chord-sheet, .sequence-scroll",
      );
      const bounds = container?.getBoundingClientRect();
      if (
        rect.bottom <= 0 ||
        rect.top >= innerHeight ||
        rect.right <= 0 ||
        rect.left >= innerWidth ||
        (bounds &&
          (rect.bottom <= bounds.top ||
            rect.top >= bounds.bottom ||
            rect.right <= bounds.left ||
            rect.left >= bounds.right))
      ) {
        dismiss();
        return;
      }
      setPosition(
        chordPreviewPosition(rect, popup.getBoundingClientRect(), {
          width: innerWidth,
          height: innerHeight,
        }),
      );
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    const resize = new ResizeObserver(place);
    resize.observe(element);
    resize.observe(popup);
    const changes = new MutationObserver(place);
    changes.observe(element, {
      attributes: true,
      attributeFilter: ["data-chord"],
    });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    window.addEventListener("keydown", escape);
    place();
    return () => {
      const descriptions = (
        element.getAttribute("aria-describedby")?.split(/\s+/) ?? []
      ).filter((value) => value && value !== id);
      if (descriptions.length)
        element.setAttribute("aria-describedby", descriptions.join(" "));
      else element.removeAttribute("aria-describedby");
      resize.disconnect();
      changes.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("keydown", escape);
    };
  }, [target, id, dismiss]);
  const chord = target && findGuitarChord(target.label);
  const piano =
    target && instrument === "piano" && findPianoChord(target.label);
  return {
    dismiss,
    bindings: {
      onPointerOver: (event: PointerEvent<HTMLElement>) => {
        if (event.pointerType === "touch") return;
        const element = trigger(event.target);
        if (
          element &&
          !(
            event.relatedTarget instanceof Node &&
            element.contains(event.relatedTarget)
          )
        )
          show(element);
      },
      onPointerOut: (event: PointerEvent<HTMLElement>) => {
        const element = trigger(event.target);
        if (
          !element ||
          (event.relatedTarget instanceof Node &&
            (element.contains(event.relatedTarget) ||
              card.current?.contains(event.relatedTarget)))
        )
          return;
        leave();
      },
      onFocus: (event: FocusEvent<HTMLElement>) => {
        const element = trigger(event.target);
        if (element) {
          focused.current = element;
          show(element, true);
        }
      },
      onBlur: (event: FocusEvent<HTMLElement>) => {
        if (trigger(event.target)) {
          focused.current = null;
          leave();
        }
      },
    },
    preview: target
      ? createPortal(
          <div
            ref={card}
            id={id}
            className={`chord-hover-preview ${instrument === "piano" ? "piano-preview" : ""}`}
            role="tooltip"
            aria-label={`Cómo tocar ${target.label}`}
            style={{
              left: position?.left ?? 0,
              top: position?.top ?? 0,
              visibility: position ? "visible" : "hidden",
            }}
            onPointerEnter={hold}
            onPointerLeave={leave}
          >
            {piano ? (
              <>
                <p>{piano.name}</p>
                <PianoDiagram label={target.label} chord={piano} />
                <small>Bajo: {piano.bass.name}</small>
              </>
            ) : chord && instrument === "guitar" ? (
              <>
                <p>{chord.name}</p>
                <ChordDiagram
                  label={target.label}
                  voicing={chord.voicings[0]}
                />
              </>
            ) : (
              <>
                <strong>{target.label}</strong>
                <p>Sin diagrama para este acorde</p>
              </>
            )}
          </div>,
          document.body,
        )
      : null,
  };
}
