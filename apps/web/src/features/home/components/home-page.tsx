"use client";

import { Brand } from "@quieter/ui/brand";
import { LinkButton } from "@quieter/ui/button";
import { Link } from "@tanstack/react-router";
import {
  domAnimation,
  LazyMotion,
  m,
  useReducedMotion,
  useScroll,
  useTransform,
} from "motion/react";
import { useRef } from "react";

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

const HeroPreview = () => {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({
    offset: ["start end", "start 35%"],
    target: ref,
  });
  const scale = useTransform(scrollYProgress, [0, 1], [0.98, 1]);
  const y = useTransform(scrollYProgress, [0, 1], [16, 0]);

  return (
    <Reveal className="home-hero-preview" delay={0.24} onMount>
      <m.div
        className="home-hero-preview-desktop"
        ref={ref}
        // oxlint-disable-next-line shadcn/no-inline-styles -- The preview settles with a bounded scroll-linked transform.
        style={reduced === true ? undefined : { scale, y }}
      >
        <ScaledPreview baseWidth={1440} initialScale={1184 / 1440}>
          <AppPreview />
        </ScaledPreview>
      </m.div>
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

const Hero = () => (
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
          <LinkButton
            search={{ returnTo: "/auth" }}
            to="/site-password"
            variant="secondary"
          >
            Access
          </LinkButton>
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
            Bring your Gmail, or run mail on your own domain. Everything you do
            in Quieter, your apps and agents can do through the API and MCP.
          </span>
          <span className="home-narrow">
            Bring your Gmail, or run mail on your own domain. Your apps and
            agents get the same access through the API and MCP.
          </span>
        </Reveal>
        <Reveal
          onMount
          className="home-waitlist-wrap"
          delay={0.18}
          id="waitlist"
        >
          <WaitlistForm className="home-waitlist" />
        </Reveal>
      </div>
      <HeroPreview />
    </div>
  </section>
);

export const HomePage = () => (
  <LazyMotion features={domAnimation}>
    <div className="home-page dark">
      <main>
        <Hero />
        <HomeSections />
      </main>
    </div>
  </LazyMotion>
);
