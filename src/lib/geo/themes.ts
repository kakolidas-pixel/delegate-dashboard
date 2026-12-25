/**
 * The five cartographic appearances, plus optional imagery. Ink, paper, signal and
 * ground come from the design system; the muted map tints are the map's own.
 */
import tokens from "../../../design-system/tokens.json";

const token = (name: string, theme: "paper" | "wall" = "paper"): string => {
  const value = tokens.color.tokens.find((t) => t.name === name)?.value as string | Record<string, string> | undefined;
  if (!value) throw new Error(`No design token ${name}`);
  return typeof value === "string" ? value : value[theme]!;
};
const INK = token("ink");
const WHITE = token("paper-white");

export const THEME_IDS = ["political", "administrative", "terrain", "maritime", "situation", "satellite"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export type Theme = {
  label: string;
  note: string;
  sea: string;
  seaName: string;
  /** Colour of names on land. */
  ink: string;
  /** One colour, or one per neighbour group so that adjacent countries differ. */
  land: string | string[];
  border: string;
  admin: string;
  /** Strength of subdivision lines: 0 hides them until close. */
  adminWidth: number;
  water: string;
  halo: string;
  /** Elevation tints, as [metres, colour], where the theme shows height. */
  relief?: [number, string][];
  hillshade?: number;
};

const PAPER_TINTS = ["#e8dcc0", "#d9e3cd", "#efd9cf", "#dbe0e8", "#e9e3b8", "#d6e6df", "#e6d6e2", "#e0d8c8", "#d3ddc0"];

export const THEMES: Record<ThemeId, Theme> = {
  political: { label: "Political", note: "Countries and capitals.", sea: "#bcd6e6", seaName: "#32596e", land: PAPER_TINTS, border: "#4a5a52", admin: "#8a948c", adminWidth: 0.4, water: "#bcd6e6", ink: INK, halo: WHITE },
  administrative: { label: "Administrative", note: "States, provinces and regions.", sea: "#c9dbe4", seaName: "#32596e", land: token("parchment"), border: INK, admin: "#6d5a2c", adminWidth: 1.1, water: "#c9dbe4", ink: INK, halo: WHITE },
  terrain: {
    label: "Terrain",
    note: "Relief and sea floor.",
    sea: "#a9c8da",
    seaName: "#17384a",
    land: "#cfd6ae",
    border: "#3d463f",
    admin: "#6b705c",
    adminWidth: 0.4,
    water: "#a9c8da",
    ink: INK,
    halo: WHITE,
    relief: [[-8000, "#4a7390"], [-3000, "#6f9cb8"], [-200, "#9fc3d8"], [-1, "#bcd8e6"], [0, "#b9cf9a"], [300, "#d3d9a3"], [1000, "#d8c48a"], [2200, "#b39366"], [3800, "#9a8577"], [5500, "#f4f2ee"]],
    hillshade: 0.45,
  },
  maritime: {
    label: "Maritime",
    note: "Seas, straits and depth.",
    sea: "#8fb8d0",
    seaName: "#0c2a3d",
    land: "#d9d5c6",
    border: "#77786c",
    admin: "#a3a498",
    adminWidth: 0.3,
    water: "#8fb8d0",
    ink: INK,
    halo: WHITE,
    relief: [[-8000, "#1f4668"], [-5000, "#34648a"], [-3000, "#5487aa"], [-1000, "#7aa9c6"], [-200, "#a3cadd"], [-1, "#cbe3ee"], [0, "#d9d5c6"], [9000, "#d9d5c6"]],
    hillshade: 0.25,
  },
  situation: { label: "Situation room", note: "Black ground, for the projector and long sessions.", sea: token("table", "wall"), seaName: token("on-table-muted", "wall"), land: token("table-high", "wall"), border: token("seam-strong", "wall"), admin: token("seam", "wall"), adminWidth: 0.6, water: token("table", "wall"), ink: WHITE, halo: token("table", "wall") },
  satellite: { label: "Satellite", note: "Imagery supplied by the operator.", sea: "#06131c", seaName: WHITE, land: "rgba(0,0,0,0)", border: WHITE, admin: "#d8d8d8", adminWidth: 0.5, water: "rgba(0,0,0,0)", ink: WHITE, halo: "#000000" },
};

export const SIGNAL = token("signal");
export const BRASS = token("brass");
