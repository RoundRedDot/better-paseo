import { useEffect, useMemo, useState } from "react";
import { Image } from "react-native";
import type { ViewportSize } from "./zoom-geometry";

export function useNaturalImageSize(uri: string | undefined, width?: number | null, height?: number | null) {
  const [decoded, setDecoded] = useState<{ uri: string; size: ViewportSize } | null>(null);
  const natural = useMemo(() => width && height ? { width, height } : decoded && decoded.uri === uri ? decoded.size : null,
    [width, height, decoded, uri]);
  // A header that gave no size still leaves the decoded image to ask.
  useEffect(() => {
    if (!uri || natural) return;
    let live = true;
    Image.getSize(
      uri,
      (w, h) => {
        if (live && w > 0 && h > 0) setDecoded({ uri, size: { width: w, height: h } });
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [natural, uri]);
  return natural;
}
