import { ArrowDown01Icon, SparklesIcon } from "@hugeicons/core-free-icons";
import type { ChatModel } from "@quieter/ai/chat-models";
import { ModelLabLogo } from "@quieter/app/features/chat/components/model-lab-logo";
import { orpc } from "@quieter/app/lib/orpc";
import { Button } from "@quieter/ui/button";
import { CommandMenu } from "@quieter/ui/command-menu";
import { Icon } from "@quieter/ui/icon";
import { CheckIcon } from "@quieter/ui/icons";
import { Input } from "@quieter/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@quieter/ui/popover";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import type { KeyboardEvent } from "react";

import {
  getChatModelItems,
  getSelectedChatModel,
} from "../domain/chat-model-options";
import type { ChatModelCatalog } from "../domain/chat-model-options";

const modelRateFormatter = new Intl.NumberFormat("en", {
  maximumSignificantDigits: 2,
});

export const CurrentChatModelMark = () => (
  <span className="flex shrink-0">
    <CheckIcon className="size-3.5" />
    <span className="sr-only">Current model</span>
  </span>
);

// Tracks the label's natural width on its clipping parent so the trigger
// resizes smoothly when the selected model changes. The first measurement
// replaces `auto`, which does not transition, so mounting never animates.
const followLabelWidth = (label: HTMLSpanElement) => {
  const observer = new ResizeObserver(([entry]) => {
    const width = entry?.borderBoxSize[0]?.inlineSize;
    if (width !== undefined && label.parentElement !== null) {
      label.parentElement.style.width = `${width}px`;
    }
  });
  observer.observe(label);
  return () => {
    observer.disconnect();
  };
};

export const ChatModelPicker = ({
  disabled,
  model,
  modelCatalog,
  onModelChange,
}: {
  disabled?: boolean;
  model: ChatModel | "auto";
  modelCatalog: ChatModelCatalog;
  onModelChange: (model: ChatModel | "auto") => void;
}) => {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const listId = useId();
  const { availableModels } = modelCatalog;
  const rates = useQuery({
    ...orpc.chat.modelTokenRates.queryOptions(),
    enabled: open,
    staleTime: 15 * 60 * 1000,
  });
  const autoModel = getSelectedChatModel(
    modelCatalog.model,
    availableModels
  )?.label;
  const tokenRates = new Map<ChatModel, number>();
  let lowestPaidRate = Infinity;
  for (const { model: ratedModel, tokenPairRate } of rates.data ?? []) {
    if (!availableModels.includes(ratedModel)) {
      continue;
    }
    tokenRates.set(ratedModel, tokenPairRate);
    if (tokenPairRate > 0) {
      lowestPaidRate = Math.min(lowestPaidRate, tokenPairRate);
    }
  }
  const hasRateComparison = Number.isFinite(lowestPaidRate);
  const items = getChatModelItems(search, availableModels);
  let menuStatus =
    "Model, message length, and tool use affect AI credit usage.";
  if (modelCatalog.status !== undefined) {
    menuStatus = modelCatalog.status;
  } else if (items.length === 0) {
    menuStatus = "No matching models.";
  } else if (hasRateComparison) {
    menuStatus =
      "Rates compare equal input and output tokens. Actual credits vary with message length and tool use.";
  }
  const activeIndex = Math.max(
    0,
    items.findIndex(({ id }) => id === highlightedId)
  );
  const selectedModel = getSelectedChatModel(model, availableModels);
  const currentModel = selectedModel?.value ?? "auto";

  const selectModel = (index: number) => {
    const item = items[index];
    if (item !== undefined) {
      onModelChange(item.model);
      setOpen(false);
    }
  };

  const highlightModel = (index: number) => {
    setHighlightedId(items[index]?.id ?? null);
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Safari can clear isComposing before the IME confirmation key event.
    // oxlint-disable-next-line typescript/no-deprecated
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      selectModel(activeIndex);
      return;
    }
    if (
      (event.key === "ArrowUp" || event.key === "ArrowDown") &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      if (items.length > 0) {
        const nextIndex =
          (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + items.length) %
          items.length;
        highlightModel(nextIndex);
        document
          .querySelector(`#${CSS.escape(`${listId}-${nextIndex}`)}`)
          ?.scrollIntoView({ block: "nearest" });
      }
    }
  };

  return (
    <Popover
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen) {
          setSearch("");
          setHighlightedId(null);
        }
      }}
      open={open}
    >
      <PopoverTrigger
        disabled={disabled}
        render={<Button className="min-w-0 shrink" size="sm" variant="ghost" />}
      >
        <span className="sr-only">Choose model, </span>
        {selectedModel ? <ModelLabLogo lab={selectedModel.group} /> : null}
        {/* oxlint-disable-next-line shadcn/no-arbitrary-values -- Animate the measured label width, not unrelated properties. */}
        <span className="min-w-0 overflow-hidden transition-[width] duration-(--app-motion-duration-layout) ease-(--app-motion-ease-out) motion-reduce:transition-none">
          <span className="block w-max" ref={followLabelWidth}>
            {selectedModel?.shortLabel ?? "Auto"}
          </span>
        </span>
        <Icon aria-hidden icon={ArrowDown01Icon} />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        chrome="bare"
        collisionPadding={16}
        data-assistant-panel
        side="top"
      >
        <PopoverTitle className="sr-only">Choose model</PopoverTitle>
        <CommandMenu
          activeIndex={activeIndex}
          id={listId}
          items={items.map((item) => {
            const rate =
              item.model === "auto" ? undefined : tokenRates.get(item.model);
            let description: string | undefined =
              item.model === "auto" ? autoModel : undefined;
            if (item.model !== "auto" && rates.data !== undefined) {
              if (rate === undefined) {
                description = "Rate unavailable";
              } else if (rate === 0) {
                description = "No token charge listed";
              } else if (hasRateComparison) {
                description = `${modelRateFormatter.format(rate / lowestPaidRate)}× lowest paid token rate`;
              }
            }
            return {
              ...item,
              description,
              icon:
                item.lab === undefined ? (
                  <Icon icon={SparklesIcon} />
                ) : (
                  <ModelLabLogo lab={item.lab} />
                ),
              shortcut:
                item.model === currentModel ? (
                  <CurrentChatModelMark />
                ) : undefined,
            };
          })}
          label="Models"
          onHighlight={highlightModel}
          onSelect={selectModel}
          search={
            <Input
              aria-activedescendant={
                items.length > 0 ? `${listId}-${activeIndex}` : undefined
              }
              aria-autocomplete="list"
              aria-controls={listId}
              aria-expanded={open}
              aria-label="Search models"
              autoComplete="off"
              chrome="command"
              onChange={(event) => {
                setSearch(event.target.value);
                setHighlightedId(null);
              }}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search models or labs…"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- Input renders an input with an external model listbox.
              role="combobox"
              size="sm"
              value={search}
            />
          }
          selectionHint={false}
          status={menuStatus}
        />
      </PopoverContent>
    </Popover>
  );
};
