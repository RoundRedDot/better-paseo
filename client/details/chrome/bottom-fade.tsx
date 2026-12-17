import { createContext, useContext } from "react";
import { View } from "react-native";
import { fadeGradientStyle } from "../../ui/fade-gradient";

export const PanelSurface = createContext<string | null>(null);

export function BottomFade() {
  const surface = useContext(PanelSurface);
  if (!surface) return null;
  return <View testID="details-bottom-fade" pointerEvents="none"
    style={[{ position: "absolute", left: 0, right: 0, bottom: 0, height: 16 }, fadeGradientStyle(surface)]} />;
}
