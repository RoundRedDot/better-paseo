import { createContext, useContext } from "react";
import { Text, type TextProps } from "react-native";
import { contentTextProps, contentTextStyle } from "./content-text";
import { selectionColorProps } from "../components/text-selection";

export function ProseText({ style, ...props }: TextProps) {
  return <Text selectable style={[style, contentTextStyle()]} {...selectionColorProps()} {...props} {...contentTextProps()} />;
}

export function ProseSpan({ style, ...props }: TextProps) {
  return <Text style={[style, contentTextStyle()]} {...props} {...contentTextProps()} />;
}

export interface ProseRedraw {
  /** Whether the drawer is sliding in. */
  sliding(): boolean;
  /** Calls `listener` each time the drawer comes to rest after sliding in; returns its removal. */
  onRedraw(listener: () => void): () => void;
}

export const ProseRedrawContext = createContext<ProseRedraw | null>(null);

export const ProseSelectionContext = createContext(false);

export function SelectableText(props: TextProps) {
  return useContext(ProseSelectionContext) ? <ProseText {...props} /> : <Text selectable {...selectionColorProps()} {...props} />;
}

export function SelectableSpan(props: TextProps) {
  return <Text {...props} />;
}
