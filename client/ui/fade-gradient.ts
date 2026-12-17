import { Platform, type ViewStyle } from "react-native";
import { withAlpha } from "../components/theme-tokens";

export type FadeDirection = "to bottom" | "to top" | "to right" | "to left";

/**
 * One continuous fade gradient from `color`'s own clear stop to `color`.
 *
 * Stepped translucent Views show horizontal/vertical bands, especially over
 * images, code blocks, or dense displays. Using `color` at alpha 0 instead of
 * CSS `transparent` (clear black) avoids unpremultiplied grey bands on native
 * light surfaces.
 */
export function fadeGradientStyle(color: string, direction: FadeDirection = "to bottom"): ViewStyle {
  const image = `linear-gradient(${direction}, ${withAlpha(color, 0)}, ${color})`;
  return (Platform.OS === "web" ? { backgroundImage: image } : { experimental_backgroundImage: image }) as ViewStyle;
}
