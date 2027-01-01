export const DEFAULT_ANNOUNCEMENT = {
  enabled: false,
  title: "",
  heading: "",
  body: "",
  ctaText: "",
  ctaLink: "/shop",
  image: null,
};

export function storefrontAnnouncement(announcement) {
  if (!announcement?.ctaLink) return announcement;
  let target;
  try {
    target = new URL(announcement.ctaLink, "https://auraplayground.com");
  } catch {
    return announcement;
  }
  if (["auraplayground.com", "www.auraplayground.com"].includes(target.hostname) &&
      /^\/(?:skills?|tools)(?:\/|$)/i.test(target.pathname)) return { ...DEFAULT_ANNOUNCEMENT };
  return announcement;
}
