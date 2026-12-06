import type { InboxZeroVariant } from "./inbox-zero-state";

// Sprites are drawn on a 32 x 22 cell grid. Each row is [y, x, run]; every
// character in a run is one cell and maps to a tone in inbox-zero-art.css:
// K outline, d interior, k s m b l h neutrals dark to light,
// 4 3 1 2 paper outline, fold, body and flap, g G Done and pressed Done.
type SpriteRow = readonly [y: number, x: number, run: string];
type SpritePath = { d: string; tone: string };

const toPaths = (rows: readonly SpriteRow[], dx = 0, dy = 0): SpritePath[] => {
  const byTone = new Map<string, string>();
  for (const [y, x, run] of rows) {
    for (const { 0: cells, index } of run.matchAll(/(?<cell>.)\k<cell>*/gu)) {
      const tone = cells.charAt(0);
      if (tone !== ".") {
        byTone.set(
          tone,
          `${byTone.get(tone) ?? ""}M${x + index + dx} ${y + dy}h${cells.length}v1h-${cells.length}z`
        );
      }
    }
  }
  return [...byTone].map(([tone, d]) => ({ d, tone }));
};

const ENVELOPE: SpriteRow[] = [
  [0, 0, "4".repeat(18)],
  [1, 0, `433${"2".repeat(12)}334`],
  [2, 0, `4113${"2".repeat(10)}3114`],
  [3, 0, `411133${"2".repeat(6)}331114`],
  [4, 0, "411111322223111114"],
  [5, 0, "411111133331111114"],
  [6, 0, `4${"1".repeat(16)}4`],
  [7, 0, `4${"1".repeat(16)}4`],
  [8, 0, `4${"1".repeat(15)}34`],
  [9, 0, `4${"1".repeat(15)}34`],
  [10, 0, `4${"3".repeat(16)}4`],
  [11, 0, "4".repeat(18)],
];

const TRAY_BACK: SpriteRow[] = [
  [8, 5, `K${"l".repeat(20)}K`],
  [9, 4, `Ks${"k".repeat(20)}bK`],
  [10, 4, `Ks${"s".repeat(20)}bK`],
  [11, 3, `Ks${"m".repeat(22)}bK`],
  [12, 3, `Ks${"m".repeat(22)}bK`],
  [13, 2, `Ks${"m".repeat(24)}bK`],
  [14, 2, `Ks${"m".repeat(24)}bK`],
  [15, 10, "m".repeat(12)],
  [16, 11, "m".repeat(10)],
];

// The front wall has the scoop of a desk letter tray; the floor shows through it.
const TRAY_FRONT: SpriteRow[] = [
  [15, 1, `K${"h".repeat(7)}s${".".repeat(12)}b${"h".repeat(7)}K`],
  [16, 1, `Kl${"b".repeat(6)}hh${".".repeat(10)}hh${"b".repeat(6)}sK`],
  [17, 1, `Kl${"b".repeat(8)}${"h".repeat(10)}${"b".repeat(8)}sK`],
  [18, 1, `Kl${"b".repeat(26)}sK`],
  [19, 1, `K${"s".repeat(28)}K`],
  [20, 2, "K".repeat(28)],
];

const GLINT: SpriteRow[] = [
  [11, 22, "bb.b"],
  [12, 21, "bb.b"],
  [13, 20, "bb.b"],
  [14, 19, "bb.b"],
];

const labelRows = (fill: string, ink: string, check: boolean): SpriteRow[] => {
  const mark = check
    ? ["11111g1", "1111g11", "1g1g111", "11g1111"]
    : ["1111111", "1111111", "1111111", "1111111"];
  return [
    [13, 11, "4".repeat(9)],
    ...mark.map((cells, row): SpriteRow => [
      14 + row,
      11,
      `4${cells.replaceAll("1", fill).replaceAll("g", ink)}4`,
    ]),
    [18, 11, "4".repeat(9)],
  ];
};

const BOX_FRONT: SpriteRow[] = [
  [11, 4, `K${"h".repeat(22)}K`],
  ...[12, 13, 14, 15, 16, 17, 18, 19].map((y): SpriteRow => [
    y,
    4,
    `Kl${"b".repeat(20)}sK`,
  ]),
  [20, 4, `K${"s".repeat(22)}K`],
  [21, 5, "K".repeat(22)],
];

const BOX_OPENING: SpriteRow[] = [
  [7, 4, `Ks${"k".repeat(20)}bK`],
  [8, 4, `Ks${"d".repeat(20)}bK`],
  [9, 4, `Ks${"d".repeat(20)}bK`],
  [10, 4, `Ks${"d".repeat(20)}bK`],
];

const LID_OPEN: SpriteRow[] = [
  [0, 6, "K".repeat(20)],
  [1, 5, `Km${"s".repeat(19)}K`],
  [2, 5, `Km${"s".repeat(19)}K`],
  [3, 5, `Km${"s".repeat(19)}K`],
  [4, 5, `Km${"s".repeat(19)}K`],
  [5, 5, `K${"k".repeat(20)}K`],
  [6, 5, `K${"b".repeat(20)}K`],
];

const LID_MID: SpriteRow[] = [
  [3, 6, "K".repeat(20)],
  [4, 5, `K${"h".repeat(20)}K`],
  [5, 4, `Kh${"l".repeat(21)}K`],
  [6, 4, `K${"l".repeat(22)}K`],
  [7, 4, `K${"b".repeat(22)}K`],
];

const LID_CLOSED: SpriteRow[] = [
  [6, 5, `K${"l".repeat(20)}K`],
  [7, 4, `Khhh${"l".repeat(19)}K`],
  [8, 3, `Khh${"l".repeat(22)}K`],
  [9, 3, `K${"h".repeat(24)}K`],
  [10, 3, `Kl${"b".repeat(22)}sK`],
  [11, 3, `K${"s".repeat(24)}K`],
  [12, 4, `K${"k".repeat(22)}K`],
];

const TRAY_LAYERS = {
  back: toPaths(TRAY_BACK),
  envelope: toPaths(ENVELOPE, 7, 5),
  front: toPaths(TRAY_FRONT),
  glint: toPaths(GLINT),
};

const FILED_LAYERS = {
  envelope: toPaths(ENVELOPE, 7, -4),
  front: toPaths(BOX_FRONT),
  labelBlank: toPaths(labelRows("1", "1", false)),
  labelDone: toPaths(labelRows("1", "g", true)),
  labelPressed: toPaths(labelRows("3", "G", true)),
  lidClosed: toPaths(LID_CLOSED),
  lidMid: toPaths(LID_MID),
  lidOpen: toPaths(LID_OPEN),
  opening: toPaths(BOX_OPENING),
};

const SpriteLayer = ({
  hidden = false,
  layer,
  paths,
}: {
  hidden?: boolean;
  layer?: string;
  paths: readonly SpritePath[];
}) => (
  <g className={hidden ? "opacity-0" : undefined} data-layer={layer}>
    {paths.map(({ d, tone }) => (
      <path d={d} data-tone={tone} key={tone} />
    ))}
  </g>
);

export const InboxZeroArt = ({ variant }: { variant: InboxZeroVariant }) => (
  // Pixel art: 32 x 22 cells at 4px each. Animated layers move in whole cells.
  <svg
    aria-hidden="true"
    className="mb-5 block shrink-0 overflow-visible"
    data-inbox-zero-art={variant}
    focusable="false"
    height={88}
    shapeRendering="crispEdges"
    viewBox="0 0 32 22"
    width={128}
  >
    {variant === "tray" ? (
      <>
        <SpriteLayer layer="tray-wall" paths={TRAY_LAYERS.back} />
        <SpriteLayer layer="tray-glint" paths={TRAY_LAYERS.glint} />
        <SpriteLayer
          hidden
          layer="tray-envelope"
          paths={TRAY_LAYERS.envelope}
        />
        <SpriteLayer layer="tray-wall" paths={TRAY_LAYERS.front} />
      </>
    ) : (
      <>
        <SpriteLayer
          hidden
          layer="filed-lid-open"
          paths={FILED_LAYERS.lidOpen}
        />
        <SpriteLayer
          hidden
          layer="filed-opening"
          paths={FILED_LAYERS.opening}
        />
        <SpriteLayer
          hidden
          layer="filed-envelope"
          paths={FILED_LAYERS.envelope}
        />
        <g data-layer="filed-body">
          <SpriteLayer paths={FILED_LAYERS.front} />
          <SpriteLayer
            hidden
            layer="filed-label-blank"
            paths={FILED_LAYERS.labelBlank}
          />
          <SpriteLayer
            hidden
            layer="filed-label-pressed"
            paths={FILED_LAYERS.labelPressed}
          />
          <SpriteLayer
            layer="filed-label-done"
            paths={FILED_LAYERS.labelDone}
          />
          <SpriteLayer
            layer="filed-lid-closed"
            paths={FILED_LAYERS.lidClosed}
          />
        </g>
        <SpriteLayer hidden layer="filed-lid-mid" paths={FILED_LAYERS.lidMid} />
      </>
    )}
  </svg>
);
