export const previews = [
  { _id: "preview-camera", title: "35mm rangefinder camera", image: "/lots/camera.webp", status: "LIVE", currentPrice: 245000, startingPrice: 180000, minimumIncrement: 5000, totalBids: 6, category: "Photography", description: "A silver-and-black rangefinder with a manual focus lens. The body shows the soft wear of a camera made to be carried." },
  { _id: "preview-watch", title: "Steel mechanical wristwatch", image: "/lots/watch.webp", status: "SCHEDULED", startingPrice: 320000, category: "Watches", description: "A simple dial, brushed steel case, and brown leather strap." },
  { _id: "preview-speakers", title: "Walnut bookshelf speakers", image: "/lots/speakers.webp", status: "LIVE", currentPrice: 485000, startingPrice: 350000, minimumIncrement: 10000, category: "Audio", description: "A matched pair of wood-veneer cabinets with exposed drivers." },
  { _id: "preview-ceramics", title: "Studio pottery collection", image: "/lots/ceramics.webp", status: "SCHEDULED", startingPrice: 120000, category: "Ceramics", description: "Three hand-shaped vessels in terracotta and cream." },
];

export function money(paise, currency = "INR") {
  if (!Number.isFinite(paise)) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: paise % 100 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

export function currentPrice(lot) {
  return lot.status === "SCHEDULED" ? lot.startingPrice : lot.currentPrice ?? lot.startingPrice;
}

export function statusText(lot, preview) {
  if (preview) return lot.status === "LIVE" ? "Live preview" : "Upcoming preview";
  return {
    LIVE: "Live",
    SCHEDULED: "Upcoming",
    ENDED: "Ended",
    CANCELLED: "Cancelled",
  }[lot.status] ?? "Auction";
}

export function dueTime(value) {
  return value ? new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value)) : null;
}
