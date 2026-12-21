import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/geist";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.WOZ_PUBLIC_URL || "https://woz-staging.up.railway.app"),
  icons: { icon: "/woz.svg" },
  title: { default: "Woz | AI incident response for developers", template: "%s | Woz" },
  description: "Woz investigates production failures, tests fixes in a sandbox and sends recovery plans to Slack.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" data-scroll-behavior="smooth"><body>{children}</body></html>;
}
