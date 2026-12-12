import { createContext } from "react";

export const MailSearchFocusRequest = createContext<(() => void) | null>(null);
