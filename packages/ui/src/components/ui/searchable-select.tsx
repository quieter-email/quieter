"use client";

import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { useMemo } from "react";

import { cn } from "../../lib/cn";
import { CheckIcon, ChevronDownIcon } from "./icons";
import { Input } from "./input";
import {
  menuEmptyClassName,
  menuGroupLabelClassName,
  menuItemClassName,
  menuListPaddingClassName,
  menuSurfaceClassName,
} from "./menu-chrome";
import { anchoredPopupMotionClassName } from "./overlay-chrome";
import { PopupMenuSearch } from "./popup-menu";
import { popupSideOffset } from "./popup-surface";
import { selectTriggerVariants } from "./select";
import type { SelectTriggerProps } from "./select";
import { StableComboboxPositioner, useAnchorTrigger } from "./stable-anchor";

export type SearchableSelectOption = {
  description?: string;
  /** Short trailing text on the same line, such as an email that tells apart equal names. */
  detail?: string;
  /** Options that share a group render under that heading, in first-seen order. */
  group?: string;
  keywords?: string[];
  label: string;
  value: string;
};

export type SearchableSelectProps<Value extends string | null = string> = Pick<
  SelectTriggerProps,
  "aria-label" | "chrome" | "className" | "disabled" | "id" | "size" | "variant"
> & {
  emptyMessage?: string;
  matchTriggerWidth?: boolean;
  onValueChange: (value: string) => void;
  options: SearchableSelectOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  value: Value;
};

export const SearchableSelect = ({
  "aria-label": ariaLabel,
  chrome = "default",
  className,
  disabled,
  emptyMessage = "No matches found.",
  id,
  matchTriggerWidth = false,
  onValueChange,
  options,
  placeholder,
  searchPlaceholder = "Search options",
  size = "default",
  value,
  variant = "default",
}: SearchableSelectProps<string | null>) => {
  const [anchorTrigger, rememberTrigger] = useAnchorTrigger();
  const { registerTrigger } = anchorTrigger;
  const isGrouped = options.some((option) => option.group !== undefined);
  const items = useMemo(() => {
    const accessors = {
      getLabel: (option: SearchableSelectOption) => option.label,
      getValue: (option: SearchableSelectOption) => option.value,
    };
    if (!isGrouped) {
      return ComboboxPrimitive.createItems(options, accessors);
    }
    const groups = new Map<string, SearchableSelectOption[]>();
    for (const option of options) {
      const label = option.group ?? "";
      groups.set(label, [...(groups.get(label) ?? []), option]);
    }
    return ComboboxPrimitive.createItems(
      [...groups].map(([label, groupOptions]) => ({
        items: groupOptions,
        label,
      })),
      accessors
    );
  }, [isGrouped, options]);
  const renderOption = (option: SearchableSelectOption) => (
    <ComboboxPrimitive.Item
      className={cn(menuItemClassName, "pr-8")}
      key={option.value}
      value={option.value}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate">{option.label}</span>
        {option.description ? (
          <span className="block truncate text-caption text-muted-fg">
            {option.description}
          </span>
        ) : null}
      </span>
      {option.detail ? (
        <span className="max-w-1/2 shrink-0 truncate text-caption text-muted-fg">
          {option.detail}
        </span>
      ) : null}
      <ComboboxPrimitive.ItemIndicator className="absolute right-2.5 flex size-4 items-center justify-center text-primary">
        <CheckIcon className="size-4" />
      </ComboboxPrimitive.ItemIndicator>
    </ComboboxPrimitive.Item>
  );

  return (
    <ComboboxPrimitive.Root<string, false, SearchableSelectOption>
      autoHighlight
      disabled={disabled}
      filter={(option, query) => {
        const text = [
          option.label,
          option.value,
          option.description ?? "",
          option.detail ?? "",
          option.group ?? "",
          ...(option.keywords ?? []),
        ]
          .join(" ")
          .normalize("NFD")
          .replaceAll(/\p{Diacritic}/gu, "")
          .toLocaleLowerCase();
        return query
          .normalize("NFD")
          .replaceAll(/\p{Diacritic}/gu, "")
          .toLocaleLowerCase()
          .trim()
          .split(/\s+/u)
          .every((word) => text.includes(word));
      }}
      items={items}
      onOpenChange={rememberTrigger}
      onValueChange={(nextValue) => {
        if (nextValue !== null) {
          onValueChange(nextValue);
        }
      }}
      value={value}
    >
      <ComboboxPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          selectTriggerVariants({ chrome, size, variant }),
          className
        )}
        id={id}
        ref={registerTrigger}
      >
        <span className="min-w-0 flex-1 truncate">
          <ComboboxPrimitive.Value placeholder={placeholder} />
        </span>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-fg" />
      </ComboboxPrimitive.Trigger>
      <ComboboxPrimitive.Portal>
        <StableComboboxPositioner
          align="start"
          anchorTrigger={anchorTrigger}
          className="isolate z-50"
          collisionPadding={8}
          sideOffset={popupSideOffset}
        >
          <ComboboxPrimitive.Popup
            aria-label={ariaLabel}
            className={cn(
              anchoredPopupMotionClassName,
              menuSurfaceClassName,
              "flex max-w-(--available-width) flex-col overflow-hidden",
              {
                "max-h-[min(16rem,var(--available-height))]": !isGrouped,
                "max-h-[min(20rem,var(--available-height))]": isGrouped,
                "w-(--anchor-width)": matchTriggerWidth,
                "w-80 min-w-(--anchor-width)": !matchTriggerWidth,
              }
            )}
          >
            <PopupMenuSearch>
              <ComboboxPrimitive.Input
                aria-label={searchPlaceholder}
                placeholder={searchPlaceholder}
                render={<Input chrome="command" size="sm" />}
              />
            </PopupMenuSearch>
            <ComboboxPrimitive.Empty>
              <p className={menuEmptyClassName}>{emptyMessage}</p>
            </ComboboxPrimitive.Empty>
            <ComboboxPrimitive.List
              className={cn(
                "min-h-0 overflow-y-auto overscroll-contain empty:p-0",
                menuListPaddingClassName
              )}
            >
              {isGrouped
                ? (group: {
                    items: SearchableSelectOption[];
                    label: string;
                  }) => (
                    <ComboboxPrimitive.Group
                      items={group.items}
                      key={group.label}
                    >
                      <ComboboxPrimitive.GroupLabel
                        className={menuGroupLabelClassName}
                      >
                        {group.label}
                      </ComboboxPrimitive.GroupLabel>
                      <ComboboxPrimitive.Collection>
                        {renderOption}
                      </ComboboxPrimitive.Collection>
                    </ComboboxPrimitive.Group>
                  )
                : renderOption}
            </ComboboxPrimitive.List>
          </ComboboxPrimitive.Popup>
        </StableComboboxPositioner>
      </ComboboxPrimitive.Portal>
    </ComboboxPrimitive.Root>
  );
};
