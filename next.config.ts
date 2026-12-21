import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["pg", "pg-boss"],
  devIndicators: false,
  poweredByHeader: false,
};

export default config;
