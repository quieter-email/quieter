"use client";

import type { WaitlistOutcome } from "@quieter/app/lib/waitlist-outcome";
import { Brand } from "@quieter/ui/brand";
import { Button } from "@quieter/ui/button";
import { Link } from "@tanstack/react-router";
import { ReactLenis } from "lenis/react";
import { domAnimation, LazyMotion } from "motion/react";
import { useSyncExternalStore } from "react";

import { HomeSections } from "./home-sections";
import { HomeAtmosphericBackground } from "./lazy-webgl-backgrounds";
import { ProductPreview } from "./product-preview/product-preview";
import { Reveal } from "./reveal";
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
        <HomeAtmosphericBackground fadeBottom variant="closing" />
      </div>
      <header className="home-navigation">
        <Link aria-label="quieter home" to="/home">
          <Brand className="h-7 w-28 md:h-6 md:w-24" variant="combination" />
        </Link>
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
          <Button
            nativeButton={false}
            render={<a href="/auth">Access</a>}
            variant="secondary"
          >
            Access
          </Button>
        </nav>
      </header>
      <div className="home-hero-content">
        <h1 className="home-hero-heading">
          <Reveal onMount as="span" className="block">
            <span className="home-muted">The full</span>
            {" email "}
            <span className="home-muted">stack</span>
          </Reveal>{" "}
          <Reveal onMount as="span" className="block" delay={0.06}>
            for your every need
          </Reveal>
        </h1>
        <Reveal onMount as="p" className="home-hero-description" delay={0.12}>
          <span className="home-wide">
            Bring your Gmail, or run mail on your own domain. Send with the REST
            API and SDK, and connect your agents over MCP.
          </span>
          <span className="home-narrow">
            Bring your Gmail, or run mail on your own domain. Send with the API
            and SDK, or connect agents over MCP.
          </span>
        </Reveal>
        <Reveal
          onMount
          className="home-waitlist-wrap"
          delay={0.18}
          id="waitlist"
        >
          <WaitlistForm
            className="home-waitlist"
            initialOutcome={outcome}
            source="hero"
          />
        </Reveal>
      </div>
      <Reveal className="home-hero-preview" delay={0.24} onMount>
        <ProductPreview className="home-hero-preview-frame" name="hero" />
      </Reveal>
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
