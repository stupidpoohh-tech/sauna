import type { ModuleDef } from '@/lib/floorplan/modules';
import type { PlanObject } from '@/lib/floorplan/types';

const facilities: Record<string, string> = {
  "fan": "fan",
  "tv": "tv",
  "table": "table",
  "platform": "platform",
  "scrub_table": "scrub_table",
  "ice_room": "ice_room",
  "warm_bath": "warm",
  "hot_bath": "hot",
  "cold_bath": "cold",
  "lukewarm_bath": "shallow",
  "event_bath": "bubbles",
  "herbal_bath": "onsen",
  "outdoor_bath": "garden",
  "foot_bath": "foot",
  "dry_sauna": "dry",
  "wet_sauna": "steam",
  "hanjeungmak": "barrel",
  "loess_room": "dry",
  "salt_room": "steam",
  "bulgama": "kiln",
  "seated_shower": "showers",
  "standing_shower": "stalls",
  "washbasin": "basin",
  "locker": "locker",
  "vanity": "vanity",
  "water_purifier": "purifier",
  "scale": "scale",
  "chair": "stool",
  "bed": "lounger",
  "bench": "bench",
  "lounge": "rest",
  "door": "door"
};

const poolShapes: Partial<Record<PlanObject['shape'], [string, string]>> = {
  "circle": [
    "round",
    "cold_round"
  ],
  "ellipse": [
    "oval",
    "cold_oval"
  ],
  "square": [
    "square",
    "cold_square"
  ],
  "lshape": [
    "angle",
    "cold_angle"
  ]
};

export function facilityArt(o: PlanObject, def: ModuleDef) {
  // Keep custom colours and non-standard footprints editable with the plan geometry renderer.
  if (o.color.toLowerCase() !== def.color.toLowerCase()) return;
  if (o.type === 'bath' && o.shape !== def.shape) {
    return poolShapes[o.shape]?.[o.subtype === 'cold_bath' ? 1 : 0];
  }
  if (o.shape === def.shape) return facilities[o.subtype];
}
