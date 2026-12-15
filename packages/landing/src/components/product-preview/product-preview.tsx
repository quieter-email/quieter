import askDesktop from "./images/ask-desktop.webp";
import askMobile from "./images/ask-mobile.webp";
import calendarDesktop from "./images/calendar-desktop.webp";
import calendarMobile from "./images/calendar-mobile.webp";
import composeDesktop from "./images/compose-desktop.webp";
import composeMobile from "./images/compose-mobile.webp";
import findDesktop from "./images/find-desktop.webp";
import findMobile from "./images/find-mobile.webp";
import heroDesktop from "./images/hero-desktop.webp";
import heroMobile from "./images/hero-mobile.webp";
import reminderDesktop from "./images/reminder-desktop.webp";
import reminderMobile from "./images/reminder-mobile.webp";

const previews = {
  ask: {
    alt: "A chat about the print deadline and the email containing the research notes.",
    desktop: { height: 637, src: askDesktop, width: 518 },
    mobile: { height: 662, src: askMobile, width: 383 },
  },
  calendar: {
    alt: "Calendar shows a morning focus block and a catch-up with Maya at 1 pm.",
    desktop: { height: 418, src: calendarDesktop, width: 530 },
    mobile: { height: 449, src: calendarMobile, width: 374 },
  },
  compose: {
    alt: "A draft to Mara confirming a print run of 1,500 copies.",
    desktop: { height: 532, src: composeDesktop, width: 700 },
    mobile: { height: 514, src: composeMobile, width: 390 },
  },
  find: {
    alt: "A search for Fieldwork highlights two matching conversations.",
    desktop: { height: 297, src: findDesktop, width: 358 },
    mobile: { height: 224, src: findMobile, width: 397 },
  },
  hero: {
    alt: "Quieter inbox with Mara Chen’s cover proof marked important and labeled Product.",
    desktop: { height: 830, src: heroDesktop, width: 1328 },
    mobile: { height: 631, src: heroMobile, width: 397 },
  },
  reminder: {
    alt: "A reminder to confirm the Fieldwork print run tomorrow at 9 am.",
    desktop: { height: 286, src: reminderDesktop, width: 334 },
    mobile: { height: 298, src: reminderMobile, width: 390 },
  },
} as const;

export const ProductPreview = ({
  className,
  name,
}: {
  className?: string;
  name: keyof typeof previews;
}) => {
  const { alt, desktop, mobile } = previews[name];
  const prioritized = name === "hero";
  return (
    <picture className={className}>
      <source
        height={desktop.height}
        media="(min-width: 768px)"
        srcSet={desktop.src}
        width={desktop.width}
      />
      <img
        alt={alt}
        decoding="async"
        draggable={false}
        fetchPriority={prioritized ? "high" : undefined}
        height={mobile.height}
        loading={prioritized ? "eager" : "lazy"}
        src={mobile.src}
        width={mobile.width}
      />
    </picture>
  );
};
