import {
  Copy01Icon,
  PauseIcon,
  PlayIcon,
  ShuffleIcon,
  SlidersHorizontalIcon,
  Undo02Icon,
} from "@hugeicons/core-free-icons";
import { MailLayoutRegion } from "@quieter/app/features/motion/mail-layout-region";
import { Button } from "@quieter/ui/button";
import { Icon } from "@quieter/ui/icon";
import type { IconProps } from "@quieter/ui/icon";
import { IconButtonTooltip } from "@quieter/ui/icon-button-tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@quieter/ui/select";
import { Tabs, TabsList, TabsTab } from "@quieter/ui/tabs";
import { AnimatePresence } from "motion/react";

import { wallpaperSizes } from "./studio-options";
import type { StudioView } from "./studio-state";

const DockButton = ({
  icon,
  label,
  onClick,
  pressed,
}: {
  icon: IconProps["icon"];
  label: string;
  onClick: () => void;
  pressed?: boolean;
}) => (
  <IconButtonTooltip label={label}>
    <Button
      aria-label={label}
      aria-pressed={pressed}
      onClick={onClick}
      size="icon-sm"
      variant="ghost"
    >
      <Icon aria-hidden icon={icon} />
    </Button>
  </IconButtonTooltip>
);

export const StudioDock = ({
  exporting,
  onCopy,
  onExport,
  onPanelOpenChange,
  onPausedChange,
  onReset,
  onShuffle,
  onViewChange,
  onWallpaperChange,
  panelOpen,
  paused,
  view,
  wallpaper,
}: {
  exporting: boolean;
  onCopy: () => void;
  onExport: () => void;
  onPanelOpenChange: (open: boolean) => void;
  onPausedChange: (paused: boolean) => void;
  onReset: () => void;
  onShuffle: () => void;
  onViewChange: (view: StudioView) => void;
  onWallpaperChange: (index: number) => void;
  panelOpen: boolean;
  paused: boolean;
  view: StudioView;
  wallpaper: number;
}) => (
  <div className="z-50 mx-auto w-fit max-w-full rounded-xl bg-panel p-1.5 shadow-lg md:fixed md:inset-x-0 md:bottom-4">
    <AnimatePresence initial={false}>
      {view === "wallpaper" && (
        <MailLayoutRegion key="export">
          <div className="flex gap-2 p-1 pb-2">
            <div className="min-w-0 flex-1">
              <Select
                items={wallpaperSizes.map(({ label }, index) => ({
                  label,
                  value: index,
                }))}
                onValueChange={(index) => {
                  onWallpaperChange(index ?? 0);
                }}
                value={wallpaper}
              >
                <SelectTrigger aria-label="Wallpaper size" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {wallpaperSizes.map(({ label }, index) => (
                    <SelectItem key={label} value={index}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button disabled={exporting} onClick={onExport}>
              {exporting ? "Exporting" : "Export PNG"}
            </Button>
          </div>
        </MailLayoutRegion>
      )}
    </AnimatePresence>
    <div className="flex flex-wrap items-center justify-center gap-x-1">
      <Tabs
        onValueChange={(next: StudioView) => {
          onViewChange(next);
        }}
        value={view}
      >
        <TabsList>
          <TabsTab value="wallpaper" variant="compact">
            Wallpaper
          </TabsTab>
          <TabsTab value="variations" variant="compact">
            Variations
          </TabsTab>
          <TabsTab value="landing" variant="compact">
            Landing
          </TabsTab>
        </TabsList>
      </Tabs>
      <div className="flex items-center">
        <DockButton
          icon={ShuffleIcon}
          label="Shuffle shape"
          onClick={onShuffle}
        />
        <DockButton
          icon={paused ? PlayIcon : PauseIcon}
          label={paused ? "Play" : "Pause"}
          onClick={() => {
            onPausedChange(!paused);
          }}
        />
        <DockButton icon={Undo02Icon} label="Reset" onClick={onReset} />
        <DockButton icon={Copy01Icon} label="Copy settings" onClick={onCopy} />
        <DockButton
          icon={SlidersHorizontalIcon}
          label={panelOpen ? "Hide controls" : "Show controls"}
          onClick={() => {
            onPanelOpenChange(!panelOpen);
          }}
          pressed={panelOpen}
        />
      </div>
    </div>
  </div>
);
