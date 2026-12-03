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
  ask: { desktop: askDesktop, mobile: askMobile, size: [365, 666] },
  calendar: {
    desktop: calendarDesktop,
    mobile: calendarMobile,
    size: [341, 340],
  },
  compose: { desktop: composeDesktop, mobile: composeMobile, size: [341, 390] },
  find: { desktop: findDesktop, mobile: findMobile, size: [365, 210] },
  hero: { desktop: heroDesktop, mobile: heroMobile, size: [397, 600] },
  reminder: {
    desktop: reminderDesktop,
    mobile: reminderMobile,
    size: [365, 308],
  },
} as const;

export const ProductPreview = ({
  className,
  name,
}: {
  className?: string;
  name: keyof typeof previews;
}) => {
  const {
    desktop,
    mobile,
    size: [width, height],
  } = previews[name];
  const prioritized = name === "hero";
  return (
    <picture className={className}>
      <source media="(min-width: 768px)" srcSet={desktop} />
      <img
        alt=""
        decoding="async"
        draggable={false}
        fetchPriority={prioritized ? "high" : undefined}
        height={height}
        loading={prioritized ? "eager" : "lazy"}
        src={mobile}
        width={width}
      />
    </picture>
  );
};
