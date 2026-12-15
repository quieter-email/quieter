"use client";

import { PublicSiteLink } from "@quieter/app/components/public-site-link";
import type { WaitlistOutcome } from "@quieter/app/lib/waitlist-outcome";
import { Brand } from "@quieter/ui/brand";
import { Button } from "@quieter/ui/button";
import { ReactLenis } from "lenis/react";
import { domAnimation, LazyMotion } from "motion/react";
import { useSyncExternalStore } from "react";

import { HomeSections } from "./home-sections";
import { HomeLightField } from "./lazy-light-field";
import { ProductPreview } from "./product-preview/product-preview";
import { WaitlistForm } from "./waitlist-form";

import "lenis/dist/lenis.css";
import "../home.css";

const navigationLinks = [
  { href: "#gmail", label: "Gmail" },
  { href: "#managed-mail", label: "Managed mail" },
  { href: "#api", label: "API & MCP" },
  { href: "#pricing", label: "Pricing" },
];

const SMOOTH_WHEEL_QUERY =
  "(pointer: fine) and (prefers-reduced-motion: no-preference)";

const useMediaQuery = (query: string) =>
  useSyncExternalStore(
    (onStoreChange) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onStoreChange);
      return () => {
        media.removeEventListener("change", onStoreChange);
      };
    },
    () => window.matchMedia(query).matches,
    () => false
  );

const Hero = ({ outcome }: { outcome?: WaitlistOutcome }) => (
  <section className="home-hero">
    <div className="home-hero-card">
      <div aria-hidden className="home-shader">
        <HomeLightField section="hero" />
      </div>
      <header className="home-navigation">
        <PublicSiteLink aria-label="quieter home" href="/home">
          <Brand className="h-7 w-28 md:h-6 md:w-24" variant="combination" />
        </PublicSiteLink>
        <nav aria-label="Sections" className="home-navigation-links">
          {navigationLinks.map((link) => (
            <a
              className="home-navigation-link"
              href={link.href}
              key={link.href}
            >
              {link.label}
            </a>
          ))}
        </nav>
        <Button
          nativeButton={false}
          render={<a href="/auth">Access</a>}
          variant="secondary"
        >
          Access
        </Button>
      </header>
      <div className="home-hero-content">
        <h1 className="home-hero-heading">
          <span className="block">
            <span className="home-muted">The full</span>
            {" email "}
            <span className="home-muted">stack</span>
          </span>{" "}
          <span className="block">for your every need</span>
        </h1>
        <p className="home-hero-description">
          Bring your Gmail or share an inbox on your own domain. Send mail from
          your product with the API, SDK or MCP.
        </p>
        <div className="home-waitlist-wrap" id="waitlist">
          <WaitlistForm
            className="home-waitlist"
            initialOutcome={outcome}
            source="hero"
          />
        </div>
      </div>
      <div className="home-hero-preview">
        <ProductPreview className="home-hero-preview-frame" name="hero" />
      </div>
    </div>
  </section>
);

export const HomePage = ({
  closingOutcome,
  heroOutcome,
}: {
  closingOutcome?: WaitlistOutcome;
  heroOutcome?: WaitlistOutcome;
}) => {
  const smoothWheel = useMediaQuery(SMOOTH_WHEEL_QUERY);

  return (
    <LazyMotion features={domAnimation}>
      {smoothWheel && (
        <ReactLenis
          root
          options={{
            allowNestedScroll: true,
            lerp: 0.22,
            stopInertiaOnNavigate: true,
          }}
        />
      )}
      <div className="home-page dark">
        <main>
          <Hero outcome={heroOutcome} />
          <HomeSections closingOutcome={closingOutcome} />
        </main>
      </div>
    </LazyMotion>
  );
};
