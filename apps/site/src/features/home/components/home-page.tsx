"use client";

import type { WaitlistOutcome } from "@quieter/app/lib/waitlist-outcome";
import { Brand } from "@quieter/ui/brand";
import { Button } from "@quieter/ui/button";
import { Link } from "@tanstack/react-router";
import {
  domAnimation,
  LazyMotion,
  m,
  useScroll,
  useTransform,
} from "motion/react";
import { useSyncExternalStore } from "react";
import type { ReactNode } from "react";

import { HomeSections } from "./home-sections";
import { HomeAtmosphericBackground } from "./lazy-webgl-backgrounds";
import { AppPreview, InboxPanelPreview } from "./product-preview/app-preview";
import { ScaledPreview } from "./product-preview/scaled-preview";
import { Reveal } from "./reveal";
import { WaitlistForm } from "./waitlist-form";

import "../home.css";

const navigationLinks = [
  { href: "#gmail", label: "Gmail" },
  { href: "#managed-mail", label: "Managed mail" },
  { href: "#api", label: "API & MCP" },
  { href: "#pricing", label: "Pricing" },
];

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
const DESKTOP_PREVIEW_QUERY = "(min-width: 768px)";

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

const ScrollSettlingDesktopPreview = ({
  children,
}: {
  children: ReactNode;
}) => {
  const { scrollY } = useScroll();
  const scale = useTransform(scrollY, [0, 700], [1, 0.985]);
  const y = useTransform(scrollY, [0, 700], [0, -14]);

  return (
    <m.div
      className="home-hero-preview-desktop"
      // oxlint-disable-next-line shadcn/no-inline-styles -- The preview settles with a bounded scroll-linked transform after scrollY leaves 0.
      style={{ scale, y }}
    >
      {children}
    </m.div>
  );
};

const HeroPreview = () => {
  const reduced = useMediaQuery(REDUCED_MOTION_QUERY);
  const desktop = useMediaQuery(DESKTOP_PREVIEW_QUERY);
  const desktopPreview = (
    <ScaledPreview baseWidth={1440} initialScale={1184 / 1440}>
      <AppPreview />
    </ScaledPreview>
  );

  return (
    <Reveal className="home-hero-preview" delay={0.24} onMount>
      <p className="mb-2 text-body-sm text-muted-fg">Product preview</p>
      {!reduced && desktop ? (
        <ScrollSettlingDesktopPreview>
          {desktopPreview}
        </ScrollSettlingDesktopPreview>
      ) : (
        <div className="home-hero-preview-desktop">{desktopPreview}</div>
      )}
      <ScaledPreview
        baseWidth={397}
        className="home-hero-preview-mobile"
        initialScale={342 / 397}
      >
        <InboxPanelPreview />
      </ScaledPreview>
    </Reveal>
  );
};

const Hero = ({ outcome }: { outcome?: WaitlistOutcome }) => (
  <section className="home-hero">
    <div className="home-hero-card">
      <div aria-hidden className="home-shader">
        <HomeAtmosphericBackground fadeBottom variant="closing" />
      </div>
      <header className="home-navigation">
        <Link aria-label="quieter home" to="/home">
          <Brand className="h-7 w-28" variant="combination" />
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
      <HeroPreview />
    </div>
  </section>
);

export const HomePage = ({
  closingOutcome,
  heroOutcome,
}: {
  closingOutcome?: WaitlistOutcome;
  heroOutcome?: WaitlistOutcome;
}) => (
  <LazyMotion features={domAnimation}>
    <div className="home-page dark">
      <main>
        <Hero outcome={heroOutcome} />
        <HomeSections closingOutcome={closingOutcome} />
      </main>
    </div>
  </LazyMotion>
);
