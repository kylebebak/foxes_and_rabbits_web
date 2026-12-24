/**
 * Built-in colour schemes. Chosen for: high luminance contrast of prey against the background (prey
 * are small and numerous), predators clearly visible against the background, and predators told apart
 * from prey by brightness as well as hue, so the pair stays distinct with red-green colour blindness.
 */
export interface Palette {
  background: string;
  prey: string;
  pred: string;
  /** Light background: the HUD and graph switch to dark text on a light backdrop. */
  light: boolean;
}

export const paletteByName: Record<string, Palette> = {
  classic: { background: "#000000", prey: "#ffffff", pred: "#ff2626", light: false },
  paper: { background: "#f2efe6", prey: "#1d1d1f", pred: "#d63a2f", light: true },
  "deep sea": { background: "#071526", prey: "#a8ecff", pred: "#ff8c42", light: false },
  blueprint: { background: "#0f2d52", prey: "#f4f7fb", pred: "#ffd23f", light: false },
  synthwave: { background: "#14091f", prey: "#7df9ff", pred: "#ff2e6e", light: false },
  moss: { background: "#0e1a15", prey: "#cfe8a8", pred: "#c43bff", light: false },
  ember: { background: "#120d0b", prey: "#f3e6cf", pred: "#ff4a1c", light: false },
};

export const paletteNames = Object.keys(paletteByName);

/** "#rrggbb" -> [r, g, b, 1] in 0..1, for WebGL. */
export function rgba01(hex: string): [number, number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}

/** Text ("ink") and backdrop colours for the HUD and graph, as "r, g, b" for use in rgba(). */
export function uiColors(p: Palette): { ink: string; backdrop: string } {
  return p.light ? { ink: "20, 20, 24", backdrop: "255, 255, 255" } : { ink: "255, 255, 255", backdrop: "0, 0, 0" };
}
