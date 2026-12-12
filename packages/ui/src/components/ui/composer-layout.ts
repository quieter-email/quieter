"use client";

import { createContext } from "react";

export type ComposerLayout = "default" | "inline";

export const ComposerLayoutContext = createContext<ComposerLayout | null>(null);
