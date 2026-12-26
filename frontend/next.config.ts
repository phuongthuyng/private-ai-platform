import type { NextConfig } from "next";

const dev = process.env.NODE_ENV === "development";

const config: NextConfig = {
  // Nginx serves the built files, so there is no Node.js server to run or patch.
  // `next dev` sends API calls to the running stack instead.
  ...(dev
    ? {
        rewrites: async () => [
          {
            source: "/api/:path*",
            destination: `${process.env.API_URL ?? "http://localhost:8080"}/api/:path*`,
          },
        ],
      }
    : { output: "export" }),
};

export default config;
