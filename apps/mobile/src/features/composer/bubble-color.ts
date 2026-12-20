import { createContext } from "react";

/** Inline citations and mentions inherit the foreground of an inverted message bubble. */
export const BubbleMentionColor = createContext<string | undefined>(undefined);
