/**
 * Which way each Noto picture points, recorded by looking at the artwork. This is data about
 * the asset library, not about requests: a picture with no entry uses its category default.
 * "left"/"right" pictures may be mirrored, "none" never are (symmetrical, front-on, or with
 * lettering). A number is the direction in degrees of a picture that points along a line
 * (0 = right, 90 = up); those are turned to their direction of travel, not only mirrored.
 */
export type Facing = "left" | "right" | "none" | number;

const CATEGORY_DEFAULT: Record<string, Facing> = {
  "Animals & Nature": "left", "People & Body": "left", "Travel & Places": "left",
};
const EXCEPTIONS: Record<string, Facing> = {
  rocket: 45, airplane: 45, comet: 225, meteor: 225,
  "airplane-arrival": "right", "airplane-departure": "right", "wind-face": "right",
  "roller-skate": "right", "ice-skate": "right", skis: "right", "running-shoe": "right",
  "convenience-store": "none", hotel: "none", hospital: "none", "bus-stop": "none", motorway: "none",
  "map-of-japan": "none", "world-map": "none", compass: "none", watch: "none", stopwatch: "none",
  "alarm-clock": "none", "mantelpiece-clock": "none", "timer-clock": "none",
};

export function facingOf(icon: string, category: string | undefined): Facing {
  if (icon in EXCEPTIONS) return EXCEPTIONS[icon];
  if (/-facing-right(-|$)/.test(icon)) return "right";
  if (/-(oclock|thirty)$|^globe-/.test(icon)) return "none";
  return CATEGORY_DEFAULT[category ?? ""] ?? "none";
}
