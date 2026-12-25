/** Every geographical dataset the maps use. Nothing military is taken: no airports, ports or bases. */
export const NATURAL_EARTH_VERSION = "v5.1.2";
export const NATURAL_EARTH_URL = `https://raw.githubusercontent.com/nvkelso/natural-earth-vector/${NATURAL_EARTH_VERSION}/geojson`;
export const NATURAL_EARTH = [
  "ne_50m_land",
  "ne_10m_land",
  "ne_50m_admin_0_countries",
  "ne_10m_admin_0_countries",
  "ne_10m_admin_0_boundary_lines_land",
  "ne_10m_admin_0_boundary_lines_maritime_indicator",
  "ne_10m_admin_1_states_provinces",
  "ne_10m_populated_places",
  "ne_10m_lakes",
  "ne_10m_rivers_lake_centerlines",
  "ne_10m_geography_marine_polys",
  "ne_10m_geography_regions_polys",
] as const;

/** Terrarium-encoded elevation, including the sea floor. */
export const TERRAIN_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium";
export const TERRAIN_MAX_ZOOM = 5;

export const SOURCE_DIR = "data/geo-sources";
export const OUTPUT_DIR = process.env.GEO_PATH ?? "data/geo";
