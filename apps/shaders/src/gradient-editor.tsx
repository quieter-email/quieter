import { MAX_STOPS } from "@quieter/landing/light-field/settings";
import type { LightFieldColors } from "@quieter/landing/light-field/settings";
import { cn } from "@quieter/ui/cn";
import { useRef, useState } from "react";
import type { CSSProperties, PointerEvent } from "react";

type Stops = LightFieldColors["stops"];

// Handles stay inside the bar, so positions run between their centers.
const EDGE = 8;
const REMOVE_DISTANCE = 36;

const clamp = (value: number) => Math.min(1, Math.max(0, value));

const colorAt = (stops: Stops, at: number) => {
  const sorted = stops.toSorted((first, second) => first.at - second.at);
  const next = sorted.find((stop) => stop.at >= at) ?? sorted.at(-1);
  const previous = sorted.findLast((stop) => stop.at <= at) ?? sorted[0];
  if (next === undefined || previous === undefined) {
    return "#808080";
  }
  const span = next.at - previous.at;
  const mix = span <= 0 ? 0 : (at - previous.at) / span;
  return `#${[1, 3, 5]
    .map((start) => {
      const from = Number.parseInt(previous.color.slice(start, start + 2), 16);
      const to = Number.parseInt(next.color.slice(start, start + 2), 16);
      return Math.round(from + (to - from) * mix)
        .toString(16)
        .padStart(2, "0");
    })
    .join("")}`;
};

/** Click to add a color, drag to move it, pull it off the bar to remove it. */
export const GradientEditor = ({
  onChange,
  onRemove,
  onSelect,
  selected,
  stops,
}: {
  onChange: (stops: Stops) => void;
  onRemove: (index: number) => void;
  onSelect: (index: number) => void;
  /** Index of the edited color, or null while a tint is edited. */
  selected: number | null;
  stops: Stops;
}) => {
  const barRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ index: number; offset: number } | null>(null);
  const [leaving, setLeaving] = useState<number | null>(null);
  const background = stops
    .toSorted((first, second) => first.at - second.at)
    .map(
      ({ at, color }) =>
        `${color} calc(${EDGE}px + (100% - ${EDGE * 2}px) * ${at})`
    )
    .join(", ");

  const positionAt = (clientX: number) => {
    const rect = barRef.current?.getBoundingClientRect();
    return rect
      ? (clientX - rect.left - EDGE) / Math.max(1, rect.width - EDGE * 2)
      : 0;
  };

  const focusHandle = (index: number) => {
    // A new handle only exists after the next render.
    requestAnimationFrame(() => {
      barRef.current
        ?.querySelector<HTMLElement>(`[data-stop="${index}"]`)
        ?.focus({ preventScroll: true });
    });
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !(event.target instanceof Element)) {
      return;
    }
    event.preventDefault();
    const pointer = positionAt(event.clientX);
    const handle = event.target.closest<HTMLElement>("[data-stop]");
    const index = handle ? Number(handle.dataset.stop) : stops.length;
    const stop = stops[index];
    if (stop === undefined) {
      if (stops.length >= MAX_STOPS) {
        return;
      }
      const at = clamp(pointer);
      onChange([...stops, { at, color: colorAt(stops, at) }]);
    }
    drag.current = {
      index,
      offset: stop === undefined ? 0 : stop.at - pointer,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    onSelect(index);
    focusHandle(index);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const { current } = drag;
    const stop = current && stops[current.index];
    if (!current || !stop) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const outside =
      event.clientY < rect.top - REMOVE_DISTANCE ||
      event.clientY > rect.bottom + REMOVE_DISTANCE;
    setLeaving(outside && stops.length > 2 ? current.index : null);
    onChange(
      stops.with(current.index, {
        ...stop,
        at: clamp(positionAt(event.clientX) + current.offset),
      })
    );
  };

  const endDrag = () => {
    drag.current = null;
    setLeaving(null);
  };

  return (
    <div
      className="relative h-7 cursor-copy touch-none rounded-md bg-(image:--gradient) select-none"
      onLostPointerCapture={endDrag}
      onPointerCancel={endDrag}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={() => {
        if (leaving !== null) {
          onRemove(leaving);
        }
        endDrag();
      }}
      ref={barRef}
      style={
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React types omit custom properties.
        {
          "--gradient": `linear-gradient(to right, ${background})`,
        } as CSSProperties
      }
    >
      {stops.map((stop, index) => (
        <div
          aria-label={`Gradient color ${index + 1}, ${stop.color}`}
          aria-valuemax={100}
          aria-valuemin={0}
          aria-valuenow={Math.round(stop.at * 100)}
          aria-valuetext={`${Math.round(stop.at * 100)} percent`}
          className="studio-gradient-stop group absolute inset-y-0 -ml-2 flex w-4 cursor-grab items-center justify-center outline-hidden active:cursor-grabbing"
          data-stop={index}
          // oxlint-disable-next-line react/no-array-index-key -- Stops have no identity beyond their slot, and colors can repeat.
          key={index}
          onFocus={() => {
            onSelect(index);
          }}
          onKeyDown={(event) => {
            const step = event.shiftKey ? 0.1 : 0.01;
            const move = {
              ArrowDown: -step,
              ArrowLeft: -step,
              ArrowRight: step,
              ArrowUp: step,
            }[event.key];
            if (move !== undefined) {
              event.preventDefault();
              onChange(
                stops.with(index, { ...stop, at: clamp(stop.at + move) })
              );
            } else if (
              (event.key === "Backspace" || event.key === "Delete") &&
              stops.length > 2
            ) {
              event.preventDefault();
              onRemove(index);
            }
          }}
          // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Several handles share one bar and leave it when removed.
          role="slider"
          style={
            // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React types omit custom properties.
            { "--at": stop.at, "--edge": `${EDGE}px` } as CSSProperties
          }
          tabIndex={0}
        >
          <span
            className={cn(
              "studio-gradient-stop-thumb h-5 w-2.5 rounded-full border-2 border-white/70 bg-(--stop) shadow-sm group-hover:border-white group-focus-visible:ring-2 group-focus-visible:ring-ring",
              {
                "h-9 w-3.5 border-white": selected === index,
                "scale-75 opacity-30": leaving === index,
              }
            )}
            style={
              // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- React types omit custom properties.
              { "--stop": stop.color } as CSSProperties
            }
          />
        </div>
      ))}
    </div>
  );
};
