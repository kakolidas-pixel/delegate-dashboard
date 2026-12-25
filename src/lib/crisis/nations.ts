/** Matching a country on the basemap to a delegation by name. Unmatched is normal: the chair then chooses. */
const ALIASES: Record<string, string> = {
  "united states of america": "united states",
  "russian federation": "russia",
  "peoples republic of china": "china",
  "republic of korea": "south korea",
  "korea republic of": "south korea",
  "democratic peoples republic of korea": "north korea",
  "islamic republic of iran": "iran",
  turkiye: "turkey",
  "viet nam": "vietnam",
  "syrian arab republic": "syria",
  "united kingdom of great britain and northern ireland": "united kingdom",
  czechia: "czech republic",
};

export function plainName(name: string) {
  const plain = name.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("en").replace(/['’.]/g, "").replace(/^the /, "").trim();
  return ALIASES[plain] ?? plain;
}

export const nationNamed = <T extends { name: string }>(country: string, delegations: T[]): T | null => {
  const wanted = plainName(country);
  return delegations.find((d) => plainName(d.name) === wanted) ?? null;
};
