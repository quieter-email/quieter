import { Text } from "@quieter/ui/text";
import type { ReactNode } from "react";

import type { CatalogSection } from "../domain/showcase-catalog";

export const ShowcaseSection = ({
  action,
  children,
  heading = "h2",
  section,
}: {
  action?: ReactNode;
  children: ReactNode;
  heading?: "h2" | "h3";
  section: CatalogSection;
}) => (
  <section
    aria-labelledby={`${section.id}-title`}
    className="scroll-mt-6 border-t border-border pt-6"
    id={section.id}
  >
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <Text
          as={heading}
          id={`${section.id}-title`}
          size="lg"
          truncate
          weight="medium"
        >
          {section.title}
        </Text>
      </div>
      {action}
    </div>
    <div className="mt-3">{children}</div>
  </section>
);
