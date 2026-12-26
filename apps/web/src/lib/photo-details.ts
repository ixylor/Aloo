/** Plain-word names for the bits reported by the binary engine's photoDetails(). */
const labels: [bit: number, label: string][] = [
  [1 << 1, "Location (GPS)"],
  [1 << 2, "Camera model"],
  [1 << 3, "Date taken"],
  [1 << 0, "Camera settings"],
  [1 << 4, "Editing history"],
  [1 << 5, "Captions and author"],
  [1 << 9, "Content Credentials (may include location, camera and creator)"],
  [1 << 10, "Other camera data"],
  [1 << 6, "Text notes"],
  [1 << 7, "Date saved"],
  [1 << 8, "Extra data after the picture"],
];

export function describePhotoDetails(details: number) {
  return labels.filter(([bit]) => details & bit).map(([, label]) => label);
}

export function photoDetailsSummary(details: number) {
  const found = describePhotoDetails(details);
  return found.length ? `Removed: ${found.join(", ")}` : "No hidden details found";
}
